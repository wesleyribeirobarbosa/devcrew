import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { OPEN, addCardTokens, cardForSession, commentCard, createCard, findCard, noteCardStage, readBoard, stageHas, updateCard } from '../board.js';
import { projectDir } from '../paths.js';
import { canonicalRole, findRole, loadRoles } from '../roles.js';
import { columnOwnersForProject, roleKindForProject } from '../teamBoard.js';
import { clip, verdict } from './normalize.js';
/** What starting each role means for its card. */
const START = {
    po: (c) => (c === 'todo' ? 'todo' : 'backlog'),
    'tech-lead': (c) => (c === 'doing' || c === 'review' || c === 'qa' ? 'review' : 'todo'),
    // The designer plans before development: the card stays in todo, or goes back to it.
    designer: (c) => (c === 'review' || c === 'qa' ? 'review' : 'todo'),
    dev: () => 'doing',
    // Security reviews a change that is built, or audits on its own card.
    security: (c) => (c === 'review' || c === 'qa' ? 'review' : 'doing'),
    qa: () => 'qa',
};
const NEW_STATUS = { po: 'backlog', 'tech-lead': 'todo', designer: 'todo', dev: 'doing', security: 'doing', qa: 'qa' };
/** Editors' own subagents that only look around (no card for them): Explore, Plan, Kiro's context-gatherer… */
const LOOKING = /explore|context|gather|guide|plan|search|research|statusline/i;
export const CANCEL_WORDS = /(?<![\p{L}\p{N}_])(cancel(a|ar|e|led)?|esquece|deixa (pra|para) l[aá]|desist[ea]|para tudo|n[aã]o precisa mais|never ?mind)(?![\p{L}\p{N}_])/iu;
/** Longest prompt still read as "drop it": longer text is a report or a brief, not a cancel order. */
const CANCEL_MAX_CHARS = 160;
/** Prompt-like messages that are not typed by the user: subagent hand-backs, task and system notices. */
const NOT_USER_TEXT = /^\s*<(agent-message|task-notification|system-reminder)|\[Subagent hand-back\]/i;
/** True only for a short prompt typed by the user that asks to drop the work. */
export function isCancelRequest(text) {
    const t = text.trim();
    return t.length <= CANCEL_MAX_CHARS && !NOT_USER_TEXT.test(t) && CANCEL_WORDS.test(t);
}
export { verdict };
/** The verdict of a finished role: read by normalize from its full reply, else from the detail. */
const verdictOf = (e) => e.verdict ?? verdict(e.detail);
/** Events that show a role at work in a card's column. */
const WORK_KINDS = new Set(['tool', 'tool.error', 'file.edit', 'subagent.start', 'subagent.stop', 'response']);
/**
 * Keeps the board in step with what the editors are doing, from hook events alone:
 * a team role starting creates or picks up the session's card and moves it, QA's verdict
 * finishes or rejects it, the end of a turn closes reviewed work, and a "cancel" from the
 * user drops it. It never starts agents or touches code.
 */
export class AutoBoard {
    options;
    roleCache = new Map();
    /** Sessions whose main agent did work in the current turn (edits, generic subagents). */
    worked = new Set();
    /** The tokens each session had already spent, to charge cards only with what comes after. */
    seen = new Map();
    /**
     * Kiro subagents whose start was seen (its PreToolUse hook), per "session|role". Projects
     * that have not run `devcrew sync` since only report the end: their start is made up then.
     */
    kiroRunning = new Map();
    /** Sessions already known (loaded from disk) start from what they had spent, not from zero. */
    constructor(sessions = [], options = {}) {
        this.options = options;
        for (const s of sessions) {
            this.seen.set(s.key, structuredClone(s.models));
            if (s.source === 'kiro')
                for (const r of s.active)
                    this.kiroRunning.set(`${s.key}|${r}`, (this.kiroRunning.get(`${s.key}|${r}`) ?? 0) + 1);
        }
    }
    /** Counts Kiro subagent starts and stops. False for a stop whose start was never seen. */
    kiroStarted(key, e) {
        const k = `${key}|${e.role}`;
        const n = this.kiroRunning.get(k) ?? 0;
        if (e.kind === 'subagent.start')
            this.kiroRunning.set(k, n + 1);
        else if (n > 1)
            this.kiroRunning.set(k, n - 1);
        else
            this.kiroRunning.delete(k);
        return n > 0;
    }
    /**
     * The model behind an event: its own, else (for the main agent) the session's. Kiro's hooks
     * name no model, so Kiro uses the one selected in Kiro, when devcrew could read it.
     */
    modelOf(e, s, team) {
        if (e.model)
            return e.model;
        if (e.source === 'kiro')
            return s?.model ?? this.options.kiroModel?.() ?? null;
        // A team role (subagent) may run another model than the session: only its own counts.
        return team ? null : (s?.model ?? null);
    }
    /** Notes on the session's card which role worked in its current column, and with which model. */
    noteStage(project, key, e, s) {
        if (!WORK_KINDS.has(e.kind))
            return;
        const roles = this.roles(project);
        const found = e.role ? findRole(roles, e.role) : null;
        // Team roles by id; generic subagents by name, except the ones that only look around.
        const role = found ? found.id : e.role && !LOOKING.test(e.role) ? e.role : null;
        // Anything but the main agent may run its own model (an event without a role too: several ran).
        const model = this.modelOf(e, s, !found?.main);
        const editor = s?.source ?? (e.source === 'devcrew' ? null : e.source);
        if (!role && !model && !editor)
            return;
        const card = cardForSession(project, key);
        if (card && !stageHas(card, { role, model, editor }))
            noteCardStage(project, card.id, { role, model, editor });
    }
    /** What a session spent since the last event, per model. Null when nothing. */
    spent(s) {
        const before = this.seen.get(s.key) ?? {};
        const out = {};
        for (const [model, t] of Object.entries(s.models)) {
            const b = before[model];
            const d = {};
            let any = false;
            for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'turns']) {
                const n = (t[k] ?? 0) - (b?.[k] ?? 0);
                if (n > 0) {
                    d[k] = n;
                    any = true;
                }
            }
            if (any)
                out[model] = d;
        }
        this.seen.set(s.key, structuredClone(s.models));
        return Object.keys(out).length ? out : null;
    }
    boardKind(project, roleId) {
        return roleKindForProject(project, roleId);
    }
    roles(project) {
        const hit = this.roleCache.get(project);
        if (hit && Date.now() - hit.at < 30_000)
            return hit.roles;
        const roles = loadRoles(project);
        this.roleCache.set(project, { at: Date.now(), roles });
        return roles;
    }
    editorLabel(source) {
        return { claude: 'Claude Code', cursor: 'Grok Build', kiro: 'Kiro', codex: 'Codex', antigravity: 'Antigravity', devcrew: 'devcrew' }[source] ?? source;
    }
    /** Attach an open card to this editor session when work continues in another tool. */
    claimOpen(project, card, key, where) {
        if (card.session === key)
            return card;
        return updateCard(project, card.id, { session: key }, 'devcrew', `picked up in ${where}`);
    }
    linkCardRefs(project, key, refs, where) {
        for (const id of refs ?? []) {
            const c = findCard(project, id);
            if (c && OPEN.includes(c.status))
                return this.claimOpen(project, c, key, where);
        }
        return null;
    }
    /** Sole open card from another editor (or with no session): safe to pick up here. */
    adoptable(project, key, where) {
        if (cardForSession(project, key))
            return null;
        const editor = key.includes(':') ? key.slice(0, key.indexOf(':')) : key;
        const candidates = readBoard(project).cards.filter((c) => {
            if (!OPEN.includes(c.status) || c.session === key)
                return false;
            if (!c.session)
                return true;
            const owner = c.session.includes(':') ? c.session.slice(0, c.session.indexOf(':')) : c.session;
            return owner !== editor;
        });
        if (candidates.length !== 1)
            return null;
        return this.claimOpen(project, candidates[0], key, where);
    }
    resolveOpen(project, key, e, where) {
        return cardForSession(project, key) ?? this.linkCardRefs(project, key, e.refs, where) ?? this.adoptable(project, key, where);
    }
    /** Link refs and adopt before stage notes, so the dashboard shows the editor that is working now. */
    ensureClaimed(project, key, e) {
        const where = this.editorLabel(e.source);
        if (cardForSession(project, key)) {
            this.linkCardRefs(project, key, e.refs, where);
            return;
        }
        if (this.linkCardRefs(project, key, e.refs, where))
            return;
        this.adoptable(project, key, where);
    }
    handle(e, session) {
        const spent = session ? this.spent(session) : null;
        const project = e.project ?? session?.project;
        if (!project || !existsSync(join(projectDir(project), 'board.json')))
            return;
        try {
            // Tokens go to the open card the session works on, whichever role has it,
            // before this event moves anything.
            if (spent && session) {
                const card = cardForSession(project, session.key);
                if (card)
                    addCardTokens(project, card.id, spent, session.source);
            }
            if (!e.project)
                return;
            const key = session?.key ?? (e.session ? `${e.source}:${e.session}` : null);
            if (e.source === 'kiro' && e.role && (e.kind === 'subagent.start' || e.kind === 'subagent.stop') && key) {
                // An older Kiro hook (no PreToolUse) reports a subagent once, when it is done: it started too.
                if (!this.kiroStarted(key, e) && e.kind === 'subagent.stop')
                    this.apply(project, { ...e, kind: 'subagent.start', source: 'devcrew' }, session, key);
            }
            if (key && (e.kind === 'prompt' || e.kind === 'tool' || e.kind === 'file.edit'))
                this.ensureClaimed(project, key, e);
            // A role's work counts in the column the card was in while it worked; a start, in the one it moves to.
            if (key && e.kind !== 'subagent.start')
                this.noteStage(project, key, e, session);
            this.apply(project, e, session);
            if (key && e.kind === 'subagent.start')
                this.noteStage(project, key, e, session);
        }
        catch {
            // A locked or broken board must never break event intake.
        }
    }
    apply(project, e, s, sessionKey) {
        const key = sessionKey ?? (s ? s.key : e.session ? `${e.source}:${e.session}` : null);
        const roles = this.roles(project);
        const role = findRole(roles, e.role);
        const team = role && !role.main ? role : null;
        const where = this.editorLabel(e.source);
        // Kiro spec tasks: one card per task.
        if (e.source === 'kiro' && (e.kind === 'task.start' || e.kind === 'task'))
            return this.kiroTask(project, e, key);
        if (!key)
            return;
        const current = () => cardForSession(project, key);
        const mainRole = roles.find((r) => r.main)?.id ?? null;
        /**
         * Work outside the team's roles (the main agent editing files, a generic subagent) still gets
         * a card: the session's open card, or a new one titled with the request.
         */
        const work = (note) => {
            this.worked.add(key);
            const card = this.resolveOpen(project, key, e, where);
            if (!card) {
                const title = clip(s?.prompt || s?.last || e.title || 'Work', 90);
                createCard(project, { title, description: s?.prompt && s.prompt.length > 90 ? s.prompt : '', status: 'doing', assignee: mainRole, session: key }, 'devcrew', note);
                return;
            }
            this.claimOpen(project, card, key, where);
            // Planned or handed-back work the main agent picks up again.
            if (card.status !== 'doing' && (card.status === 'backlog' || card.status === 'todo' || ((card.status === 'review' || card.status === 'qa') && (!card.assignee || canonicalRole(card.assignee) === mainRole))))
                updateCard(project, card.id, { status: 'doing', assignee: mainRole }, 'devcrew', note);
        };
        const mainWorking = !team && (!s || !s.active.some((r) => { const x = findRole(roles, r); return x && !x.main; }));
        switch (e.kind) {
            case 'prompt': {
                const open = current();
                if (open && isCancelRequest(e.detail ?? e.title)) {
                    updateCard(project, open.id, { status: 'cancelled' }, 'human', `cancelled: "${clip(e.detail ?? e.title, 120)}"`);
                    return;
                }
                return;
            }
            case 'tool':
                return;
            case 'file.edit':
                if (mainWorking) {
                    // Kiro PostFileSave while a team subagent already has the card: not a new request.
                    if (e.source === 'kiro' && /^(Save|Create) /i.test(e.title) && (s?.active.some((r) => findRole(roles, r) && !findRole(roles, r).main) || !!cardForSession(project, key)))
                        return;
                    // Cursor child sessions only get file.edit (no prompt): never open Edit <path> cards.
                    const hasWork = !!s?.prompt || !!cardForSession(project, key) || !!this.adoptable(project, key, where) || !!this.linkCardRefs(project, key, e.refs, where);
                    if (!hasWork)
                        return;
                    work(`work started in ${where}`);
                }
                return;
            case 'subagent.start': {
                if (!team) {
                    // A generic subagent (general-purpose, general-task-execution…) doing work for the request.
                    if (e.role && !findRole(roles, e.role)?.main && !LOOKING.test(e.role))
                        work(`${e.role} started in ${where}`);
                    return;
                }
                const card = this.resolveOpen(project, key, e, where);
                if (!card) {
                    const kind = this.boardKind(project, team.id);
                    const title = clip(s?.prompt || s?.last || e.detail || `${team.title} work`, 90);
                    const col = NEW_STATUS[kind] ?? NEW_STATUS[team.id] ?? 'doing';
                    createCard(project, { title, description: s?.prompt && s.prompt.length > 90 ? s.prompt : '', status: col, assignee: team.id, session: key }, 'devcrew', `${team.title} started in ${where}`);
                    return;
                }
                const kind = this.boardKind(project, team.id);
                const to = (START[kind] ?? START[team.id] ?? (() => 'doing'))(card.status);
                this.claimOpen(project, card, key, where);
                updateCard(project, card.id, { status: to, assignee: team.id, session: key }, 'devcrew', `${team.title} started in ${where}`);
                return;
            }
            case 'subagent.stop': {
                if (!team)
                    return;
                const card = current();
                if (!card)
                    return;
                const kind = this.boardKind(project, team.id);
                const owners = columnOwnersForProject(project);
                const doingRole = owners.doing ?? 'dev';
                if (kind === 'po' && card.status === 'backlog') {
                    updateCard(project, card.id, { status: 'todo', assignee: owners.todo ?? 'tech-lead' }, team.id, 'Backlog refined');
                }
                if (kind === 'dev' && card.status === 'doing') {
                    updateCard(project, card.id, { status: 'review', assignee: team.id }, 'devcrew', 'Implementation finished');
                }
                if (kind === 'security') {
                    const v = verdictOf(e);
                    if (v === 'fail') {
                        updateCard(project, card.id, { status: 'doing', assignee: doingRole, reject: true }, 'security', 'Security found problems');
                        if (e.detail)
                            commentCard(project, card.id, 'security', `Security findings:\n${e.detail}`);
                    }
                    else if (card.status === 'doing') {
                        updateCard(project, card.id, { status: 'review', assignee: 'security' }, 'security', 'Security check finished');
                        if (e.detail)
                            commentCard(project, card.id, 'security', e.detail);
                    }
                }
                if (kind === 'qa') {
                    const v = verdictOf(e);
                    if (v === 'pass')
                        updateCard(project, card.id, { status: 'done', assignee: team.id }, team.id, 'QA passed');
                    if (v === 'fail') {
                        updateCard(project, card.id, { status: 'doing', assignee: doingRole, reject: true }, team.id, 'QA rejected');
                        if (e.detail)
                            commentCard(project, card.id, 'qa', `Rejected:\n${e.detail}`);
                    }
                }
                return;
            }
            case 'stop': {
                const ghostRoles = [];
                if (s) {
                    if (e.source === 'cursor') {
                        ghostRoles.push(...s.active.map((r) => canonicalRole(r)).filter((r) => !!r));
                        s.active = [];
                        s.agents = [];
                    }
                    else {
                        const live = new Set(s.agents.map((a) => canonicalRole(a.role)).filter((r) => !!r));
                        if (live.size)
                            s.active = s.active.filter((r) => live.has(canonicalRole(r) ?? ''));
                        else if (s.active.length) {
                            ghostRoles.push(...s.active.map((r) => canonicalRole(r)).filter((r) => !!r));
                            s.active = [];
                        }
                    }
                }
                // Cursor often omits subagentStop: treat cleared roles as finished when the turn ends.
                for (const r of ghostRoles) {
                    const ghost = findRole(roles, r);
                    if (!ghost || ghost.main)
                        continue;
                    const card = current();
                    if (!card)
                        continue;
                    if (ghost.id === 'po' && card.status === 'backlog')
                        updateCard(project, card.id, { status: 'todo', assignee: 'tech-lead' }, 'po', 'Product Owner finished the card');
                    if (ghost.id === 'dev' && card.status === 'doing')
                        updateCard(project, card.id, { status: 'review', assignee: 'dev' }, 'devcrew', 'Developer finished');
                    if (ghost.id === 'security' && card.status === 'doing')
                        updateCard(project, card.id, { status: 'review', assignee: 'security' }, 'security', 'Security check finished');
                }
                if (s && s.active.some((r) => findRole(roles, r) && !findRole(roles, r).main))
                    return;
                const worked = this.worked.delete(key);
                const card = current();
                // The main agent's own work is handed back to you at the end of the turn; the next turn
                // that does more picks it up again, and one that does not closes it.
                let waiting = null;
                if (card && worked && card.status === 'doing' && (!card.assignee || canonicalRole(card.assignee) === mainRole)) {
                    updateCard(project, card.id, { status: 'review', assignee: card.assignee ?? mainRole }, 'devcrew', 'turn finished, waiting for you');
                    waiting = card.id;
                }
                // Every card the turn handed over is done, not only the latest one (parallel subagents, one card each).
                for (const c of readBoard(project).cards) {
                    if (c.session !== key || c.id === waiting || (c.status !== 'review' && c.status !== 'qa'))
                        continue;
                    updateCard(project, c.id, { status: 'done' }, 'devcrew', 'turn finished with the work handed over');
                }
                return;
            }
        }
    }
    kiroTask(project, e, key) {
        const name = e.title.replace(/^Task (started|done|failed): /, '');
        const spec = e.detail?.replace(/^Spec: /, '');
        const title = clip(spec ? `${spec}: ${name}` : name, 90);
        const existing = readBoard(project).cards.filter((c) => c.title === title && OPEN.includes(c.status)).pop();
        if (e.kind === 'task.start') {
            if (existing)
                updateCard(project, existing.id, { status: 'doing', assignee: 'dev' }, 'devcrew', 'Kiro task started');
            else
                createCard(project, { title, status: 'doing', assignee: 'dev', session: key }, 'devcrew', 'Kiro task started');
            return;
        }
        const card = existing ?? createCard(project, { title, status: 'doing', assignee: 'dev', session: key }, 'devcrew', 'Kiro task ran');
        if (e.ok === false)
            updateCard(project, card.id, { status: 'doing' }, 'devcrew', 'Kiro task failed');
        else
            updateCard(project, card.id, { status: 'done', assignee: 'dev' }, 'devcrew', 'Kiro task done');
    }
}
