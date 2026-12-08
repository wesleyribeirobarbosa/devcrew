import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homeDir, projectDir } from '../paths.js';
import { canonicalRole, loadRoles } from '../roles.js';
import { findProject, projectsBelow } from '../registry.js';
import { eventId, normalize, relativize } from './normalize.js';
import { addTokens, claudeSessionUsage, lastModel, mainModel, noTokens } from './usage.js';
const MAX_EVENTS = 3000;
const ROTATE_AT = 10 * 1024 * 1024;
const IDLE_MS = 30 * 60 * 1000;
/** In-memory view of everything that happened, backed by ~/.devcrew/events.jsonl. */
export class Store extends EventEmitter {
    events = [];
    sessions = new Map();
    file;
    constructor(dir = homeDir()) {
        super();
        mkdirSync(dir, { recursive: true });
        this.file = join(dir, 'events.jsonl');
    }
    /** Loads past events and anything the hooks queued while the server was down. */
    load() {
        if (existsSync(this.file)) {
            const lines = readFileSync(this.file, 'utf8').trim().split('\n').slice(-MAX_EVENTS);
            for (const line of lines) {
                try {
                    this.apply(JSON.parse(line));
                }
                catch { }
            }
        }
        const spool = join(homeDir(), 'spool.jsonl');
        if (existsSync(spool)) {
            const pending = readFileSync(spool, 'utf8').trim().split('\n').filter(Boolean);
            unlinkSync(spool);
            for (const line of pending) {
                try {
                    this.ingest(JSON.parse(line));
                }
                catch { }
            }
        }
        for (const s of this.sessions.values()) {
            if (Date.now() - s.lastAt > IDLE_MS) {
                s.active = [];
                s.busy = false;
            }
        }
    }
    /** A raw hook payload from an editor. Returns null when the event is dropped. */
    ingest(env) {
        const e = normalize(env);
        // Notifications that do not need you (idle reminders) are not worth a line in the feed.
        if (e.kind === 'other' && env.data?.hook_event_name === 'Notification')
            return null;
        // Kiro's PreToolUse only matters for subagents (a `*` matcher, or an older hook, sends every tool).
        if (e.kind === 'other' && e.source === 'kiro' && env.data?.hook_event_name === 'PreToolUse')
            return null;
        e.project = this.resolveProject(env, e);
        this.attribute(e);
        const d = env.data && typeof env.data === 'object' ? env.data : {};
        // A Claude Code subagent's model is in its own transcript.
        if (e.source === 'claude' && e.kind === 'subagent.stop' && typeof d.agent_transcript_path === 'string') {
            const m = safe(() => mainModel(d.agent_transcript_path));
            if (m)
                e.model = m;
        }
        // Claude Code writes tokens and models to the session transcript: count them when a turn ends,
        // when a subagent starts or stops, and every 20 seconds while one runs. They are counted before
        // the event itself, so the tokens land on a card in the column it was in while they were spent.
        this.countClaudeUsage(e, d);
        return this.add(relativize(e));
    }
    countClaudeUsage(e, d) {
        const key = `claude:${e.session}`;
        const due = ['stop', 'subagent.start', 'subagent.stop', 'session.end', 'session.start'].includes(e.kind) || Date.now() - (this.usageAt.get(key) ?? 0) > 20_000;
        if (e.source === 'claude' && e.session && typeof d.transcript_path === 'string' && due) {
            this.usageAt.set(key, Date.now());
            const models = safe(() => claudeSessionUsage(d.transcript_path));
            const current = safe(() => lastModel(d.transcript_path)) ?? undefined;
            const s = this.sessions.get(`claude:${e.session}`);
            // Sent when the tokens change, or when only the model changed (a `/model` switch).
            if (models && Object.keys(models).length && (JSON.stringify(models) !== JSON.stringify(s?.models) || (current && current !== s?.model))) {
                this.add({ id: eventId(), at: Date.now(), source: 'claude', kind: 'usage', project: e.project, session: e.session, role: null, title: 'Usage', models, current });
            }
        }
    }
    usageAt = new Map();
    /** Which devcrew project a session works in, learned from the paths its events touch. */
    sessionProject = new Map();
    /**
     * The project an event belongs to. An editor opened on a folder of several repos reports
     * that folder, so the paths the event touches (the edited file, the command's directory)
     * decide; then what the session touched before; then the only devcrew project inside.
     */
    resolveProject(env, e) {
        const d = env.data && typeof env.data === 'object' ? env.data : {};
        const input = d.tool_input && typeof d.tool_input === 'object' ? d.tool_input : {};
        const key = e.session ? `${e.source}:${e.session}` : null;
        const workspace = e.project ? resolve(e.project) : null;
        const candidates = [d.file_path, input.file_path, input.path, input.target_file, input.notebook_path, d.cwd, input.cwd, input.working_directory].filter((p) => typeof p === 'string' && p.startsWith('/') || (typeof p === 'string' && /^[A-Za-z]:[\\/]/.test(p)));
        for (const c of candidates) {
            const found = findProject(c);
            if (found) {
                if (key)
                    this.sessionProject.set(key, found);
                return found;
            }
        }
        if (key && this.sessionProject.has(key))
            return this.sessionProject.get(key);
        if (!workspace)
            return null;
        const own = findProject(workspace);
        if (own)
            return own;
        const below = projectsBelow(workspace);
        if (below.length === 1) {
            if (key)
                this.sessionProject.set(key, below[0]);
            return below[0];
        }
        return workspace;
    }
    /**
     * Fills in who did it when the editor does not say: while subagents of a single role run
     * (one, or several in parallel) it is that role; with no subagent running it is the main
     * agent, shown as the project's main role (the Coordinator).
     */
    attribute(e) {
        if (e.role || !e.session || !e.project)
            return;
        const s = this.sessions.get(`${e.source}:${e.session}`);
        const active = s?.active ?? [];
        const main = this.mainRole(e.project);
        const working = [...new Set(active)].filter((r) => canonicalRole(r) !== main);
        if (['tool', 'tool.error', 'file.edit'].includes(e.kind) && working.length === 1) {
            e.role = working[0];
            return;
        }
        if (active.length || !['prompt', 'tool', 'tool.error', 'file.edit', 'response', 'stop'].includes(e.kind))
            return;
        if (main)
            e.role = main;
    }
    mains = new Map();
    mainRole(project) {
        const hit = this.mains.get(project);
        if (hit && Date.now() - hit.at < 30_000)
            return hit.id;
        const id = existsSync(join(projectDir(project), 'roles')) ? (loadRoles(project).find((r) => r.main)?.id ?? null) : null;
        this.mains.set(project, { at: Date.now(), id });
        return id;
    }
    add(e) {
        this.apply(e);
        this.persist(e);
        this.emit('event', e);
        return e;
    }
    persist(e) {
        try {
            if (existsSync(this.file) && statSync(this.file).size > ROTATE_AT) {
                renameSync(this.file, this.file + '.1');
                writeFileSync(this.file, this.events.slice(-MAX_EVENTS / 2).map((x) => JSON.stringify(x)).join('\n') + '\n');
            }
            appendFileSync(this.file, JSON.stringify(e) + '\n');
        }
        catch { }
    }
    apply(e) {
        // Events from before a role was renamed (intern) count for the role it is now (coordinator).
        if (e.role)
            e.role = canonicalRole(e.role);
        this.events.push(e);
        if (this.events.length > MAX_EVENTS)
            this.events.splice(0, this.events.length - MAX_EVENTS);
        if (!e.session)
            return;
        const key = `${e.source}:${e.session}`;
        let s = this.sessions.get(key);
        if (!s) {
            s = { key, source: e.source, id: e.session, project: e.project, startedAt: e.at, lastAt: e.at, ended: false, prompts: 0, tools: 0, edits: 0, errors: 0, last: '', prompt: '', busy: false, active: [], models: {}, model: null };
            this.sessions.set(key, s);
        }
        if (e.kind === 'usage' && e.models) {
            s.models = structuredClone(e.models);
            const top = Object.entries(e.models).sort((a, b) => b[1].turns - a[1].turns)[0];
            if (e.current)
                s.model = e.current;
            else if (top && !s.model)
                s.model = top[0];
            return;
        }
        if (e.model) {
            s.models[e.model] ??= noTokens();
            if (e.kind !== 'subagent.start' && e.kind !== 'subagent.stop')
                s.model = e.model;
        }
        if (e.tokens)
            addTokens((s.models[e.model ?? s.model ?? 'unknown'] ??= noTokens()), e.tokens);
        s.lastAt = Math.max(s.lastAt, e.at);
        // A session opened on a parent folder moves to the devcrew project it turns out to work in.
        if (e.project && (!s.project || (e.project !== s.project && existsSync(join(projectDir(e.project), 'roles')))))
            s.project = e.project;
        if (e.kind !== 'session.end')
            s.ended = false;
        // Waiting for you until anything else happens in the session (approved, denied, stopped).
        if (e.kind === 'waiting')
            (s.waiting = e.title), (s.waitingAt = e.at);
        else if (e.kind !== 'other')
            s.waiting = null;
        switch (e.kind) {
            case 'prompt':
                s.prompts++;
                s.last = e.title;
                s.prompt = e.detail ?? e.title;
                s.busy = true;
                s.active = [];
                break;
            case 'stop':
                s.busy = false;
                break;
            case 'tool':
                s.tools++;
                break;
            case 'file.edit':
                s.tools++;
                s.edits++;
                break;
            case 'tool.error':
                s.tools++;
                s.errors++;
                break;
            case 'subagent.start':
                if (e.role)
                    s.active.push(e.role);
                break;
            case 'subagent.stop': {
                const i = e.role ? s.active.indexOf(e.role) : -1;
                if (i !== -1)
                    s.active.splice(i, 1);
                break;
            }
            case 'session.end':
                s.ended = true;
                s.busy = false;
                s.active = [];
                break;
        }
        if (this.sessions.size > 400) {
            const oldest = [...this.sessions.values()].sort((a, b) => a.lastAt - b.lastAt)[0];
            this.sessions.delete(oldest.key);
        }
    }
    /**
     * Drops everything the dashboard knows about a project: its events and sessions, in memory
     * and in the log. The project's own files (its board) are not touched.
     */
    forget(project) {
        const abs = resolve(project);
        const inside = (p) => !!p && (p === abs || p.startsWith(abs + '/') || p.startsWith(abs + '\\'));
        this.events = this.events.filter((e) => !inside(e.project));
        for (const [key, s] of this.sessions)
            if (inside(s.project))
                this.sessions.delete(key);
        for (const [key, p] of this.sessionProject)
            if (inside(p))
                this.sessionProject.delete(key);
        try {
            if (existsSync(this.file)) {
                const keep = readFileSync(this.file, 'utf8')
                    .split('\n')
                    .filter((line) => {
                    if (!line.trim())
                        return false;
                    try {
                        return !inside(JSON.parse(line).project);
                    }
                    catch {
                        return false;
                    }
                });
                writeFileSync(this.file + '.tmp', keep.length ? keep.join('\n') + '\n' : '');
                renameSync(this.file + '.tmp', this.file);
            }
            rmSync(this.file + '.1', { force: true });
        }
        catch { }
    }
    recentSessions(limit = 60) {
        return [...this.sessions.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, limit);
    }
    recentEvents(limit = 400, project) {
        const list = project ? this.events.filter((e) => e.project === project) : this.events;
        return list.slice(-limit);
    }
}
function safe(fn) {
    try {
        return fn();
    }
    catch {
        return null;
    }
}
