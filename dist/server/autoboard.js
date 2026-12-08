import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTED, OPEN, addCardTokens, cardForSession, commentCard, createCard, findCard, readBoard, updateCard } from '../board.js';
import { projectDir } from '../paths.js';
import { findRole, loadRoles } from '../roles.js';
import { clip } from './normalize.js';
/** What starting each role means for its card. */
const START = {
    po: (c) => (c === 'todo' ? 'todo' : 'backlog'),
    'tech-lead': (c) => (c === 'doing' || c === 'review' || c === 'qa' ? 'review' : 'todo'),
    dev: () => 'doing',
    qa: () => 'qa',
};
const NEW_STATUS = { po: 'backlog', 'tech-lead': 'todo', dev: 'doing', qa: 'qa' };
export const CANCEL_WORDS = /\b(cancel(a|ar|e|led)?|esquece|deixa (pra|para) l[aá]|desist[ea]|abort(a|ar)?|para tudo|n[aã]o precisa mais|drop it|never ?mind|forget it)\b/i;
export function verdict(text) {
    let last = null;
    for (const m of (text ?? '').matchAll(/VERDICT:\s*\**\s*(pass|fail)/gi))
        last = m[1].toLowerCase();
    return last;
}
/**
 * Keeps the board in step with what the editors are doing, from hook events alone:
 * a team role starting creates or picks up the session's card and moves it, QA's verdict
 * finishes or rejects it, the end of a turn closes reviewed work, and a "cancel" from the
 * user drops it. It never starts agents or touches code.
 */
export class AutoBoard {
    roleCache = new Map();
    /** The tokens each session had already spent, to charge cards only with what comes after. */
    seen = new Map();
    /** Sessions already known (loaded from disk) start from what they had spent, not from zero. */
    constructor(sessions = []) {
        for (const s of sessions)
            this.seen.set(s.key, structuredClone(s.models));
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
    roles(project) {
        const hit = this.roleCache.get(project);
        if (hit && Date.now() - hit.at < 30_000)
            return hit.roles;
        const roles = loadRoles(project);
        this.roleCache.set(project, { at: Date.now(), roles });
        return roles;
    }
    handle(e, session) {
        const spent = session ? this.spent(session) : null;
        const project = e.project ?? session?.project;
        if (!project || !existsSync(join(projectDir(project), 'board.json')))
            return;
        try {
            // Tokens go to the card the session works on, while it is with the Developer or past it,
            // before this event moves anything.
            if (spent && session) {
                const card = cardForSession(project, session.key);
                if (card && COUNTED.includes(card.status))
                    addCardTokens(project, card.id, spent);
            }
            if (!e.project)
                return;
            this.apply(project, e, session);
        }
        catch {
            // A locked or broken board must never break event intake.
        }
    }
    apply(project, e, s) {
        const key = s ? s.key : e.session ? `${e.source}:${e.session}` : null;
        const roles = this.roles(project);
        const role = findRole(roles, e.role);
        const team = role && !role.main ? role : null;
        const where = { claude: 'Claude Code', cursor: 'Cursor', kiro: 'Kiro', devcrew: 'devcrew' }[e.source];
        // Kiro spec tasks: one card per task.
        if (e.source === 'kiro' && (e.kind === 'task.start' || e.kind === 'task'))
            return this.kiroTask(project, e, key);
        if (!key)
            return;
        const current = () => cardForSession(project, key);
        const linkRefs = () => {
            for (const id of e.refs ?? []) {
                const c = findCard(project, id);
                if (c && OPEN.includes(c.status) && c.session !== key) {
                    updateCard(project, c.id, { session: key }, 'devcrew', `picked up in ${where}`);
                    return c;
                }
            }
            return null;
        };
        switch (e.kind) {
            case 'prompt': {
                const open = current();
                if (open && CANCEL_WORDS.test(e.detail ?? e.title)) {
                    updateCard(project, open.id, { status: 'cancelled', assignee: null }, 'human', `cancelled: "${clip(e.detail ?? e.title, 120)}"`);
                    return;
                }
                linkRefs();
                return;
            }
            case 'tool':
            case 'file.edit':
                if (e.tool && /board_/.test(e.tool))
                    linkRefs();
                return;
            case 'subagent.start': {
                if (!team)
                    return;
                const card = current() ?? linkRefs();
                if (!card) {
                    const title = clip(s?.prompt || s?.last || e.detail || `${team.title} work`, 90);
                    createCard(project, { title, description: s?.prompt && s.prompt.length > 90 ? s.prompt : '', status: NEW_STATUS[team.id] ?? 'doing', assignee: team.id, session: key }, 'devcrew', `${team.title} started in ${where}`);
                    return;
                }
                const to = (START[team.id] ?? (() => 'doing'))(card.status);
                updateCard(project, card.id, { status: to, assignee: team.id, session: key }, 'devcrew', `${team.title} started in ${where}`);
                return;
            }
            case 'subagent.stop': {
                if (!team)
                    return;
                const card = current();
                if (!card)
                    return;
                if (team.id === 'po' && card.status === 'backlog')
                    updateCard(project, card.id, { status: 'todo' }, 'po', 'Product Owner finished the card');
                if (team.id === 'dev' && card.status === 'doing')
                    updateCard(project, card.id, { status: 'review' }, 'devcrew', 'Developer finished');
                if (team.id === 'qa') {
                    const v = verdict(e.detail);
                    if (v === 'pass')
                        updateCard(project, card.id, { status: 'done', assignee: null }, 'qa', 'QA passed');
                    if (v === 'fail') {
                        updateCard(project, card.id, { status: 'doing', assignee: 'dev', reject: true }, 'qa', 'QA rejected');
                        if (e.detail)
                            commentCard(project, card.id, 'qa', `Rejected:\n${e.detail}`);
                    }
                }
                return;
            }
            case 'stop': {
                if (s && s.active.some((r) => findRole(roles, r) && !findRole(roles, r).main))
                    return;
                const card = current();
                if (card && (card.status === 'review' || card.status === 'qa')) {
                    updateCard(project, card.id, { status: 'done', assignee: null }, 'devcrew', 'turn finished with the work handed over');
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
            updateCard(project, card.id, { status: 'done', assignee: null }, 'devcrew', 'Kiro task done');
    }
}
