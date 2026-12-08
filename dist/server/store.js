import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homeDir } from '../paths.js';
import { findProject } from '../registry.js';
import { normalize, relativize } from './normalize.js';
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
        for (const s of this.sessions.values())
            if (Date.now() - s.lastAt > IDLE_MS)
                s.active = [];
    }
    /** A raw hook payload from an editor. Returns null when the event is dropped. */
    ingest(env) {
        // Runs started from the dashboard report their own tool calls; the project's hooks fire too, so drop the copy.
        if (env.run)
            return null;
        const e = normalize(env);
        if (e.project)
            e.project = findProject(e.project) ?? resolve(e.project);
        return this.add(relativize(e));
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
        this.events.push(e);
        if (this.events.length > MAX_EVENTS)
            this.events.splice(0, this.events.length - MAX_EVENTS);
        if (!e.session)
            return;
        const key = `${e.source}:${e.session}`;
        let s = this.sessions.get(key);
        if (!s) {
            s = { key, source: e.source, id: e.session, project: e.project, startedAt: e.at, lastAt: e.at, ended: false, prompts: 0, tools: 0, edits: 0, errors: 0, last: '', active: [] };
            this.sessions.set(key, s);
        }
        s.lastAt = Math.max(s.lastAt, e.at);
        s.project ??= e.project;
        if (e.kind !== 'session.end')
            s.ended = false;
        switch (e.kind) {
            case 'prompt':
                s.prompts++;
                s.last = e.title;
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
                s.active = [];
                break;
        }
        if (this.sessions.size > 400) {
            const oldest = [...this.sessions.values()].sort((a, b) => a.lastAt - b.lastAt)[0];
            this.sessions.delete(oldest.key);
        }
    }
    recentSessions(limit = 60) {
        return [...this.sessions.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, limit);
    }
    recentEvents(limit = 400, project) {
        const list = project ? this.events.filter((e) => e.project === project) : this.events;
        return list.slice(-limit);
    }
}
