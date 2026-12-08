import { existsSync, readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize as normPath, resolve } from 'node:path';
import { BoardError, COLUMNS, commentCard, createCard, deleteCard, readBoard, updateCard } from '../board.js';
import { loadConfig } from '../config.js';
import { WEB_ROOT, projectDir } from '../paths.js';
import { listProjects, registerProject } from '../registry.js';
import { loadRoles } from '../roles.js';
import { Orchestrator } from './orchestrator.js';
import { Store } from './store.js';
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};
class HttpError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
export function startServer(opts) {
    const host = opts.host ?? '127.0.0.1';
    const store = opts.store ?? new Store();
    store.load();
    const orchestrator = new Orchestrator(store);
    const clients = new Set();
    const watchers = new Map();
    const broadcast = (type, data) => {
        const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const c of clients)
            c.write(msg);
    };
    const projects = () => listProjects().map((p) => {
        const c = loadConfig(p.path);
        return { ...p, name: c.name || p.name, config: { model: c.model, pipeline: c.pipeline } };
    });
    const watchBoard = (p) => {
        if (watchers.has(p.path))
            return;
        try {
            let timer;
            const w = watch(projectDir(p.path), (_e, name) => {
                if (name !== 'board.json')
                    return;
                clearTimeout(timer);
                timer = setTimeout(() => {
                    try {
                        broadcast('board', { project: p.id, board: readBoard(p.path) });
                    }
                    catch { }
                }, 60);
            });
            watchers.set(p.path, w);
        }
        catch { }
    };
    const watchAll = () => listProjects().forEach(watchBoard);
    watchAll();
    store.on('event', (e) => {
        broadcast('crew', e);
        if (e.kind === 'session.start' && e.project && existsSync(projectDir(e.project)) && !listProjects().some((p) => p.path === e.project)) {
            watchBoard(registerProject(e.project));
            broadcast('projects', projects());
        }
    });
    orchestrator.on('runs', () => broadcast('runs', orchestrator.listRuns()));
    orchestrator.on('approvals', () => broadcast('approvals', orchestrator.listApprovals()));
    const byId = (pid) => {
        const p = listProjects().find((x) => x.id === pid);
        if (!p)
            throw new HttpError(404, 'Unknown project.');
        return p;
    };
    const allowedHosts = (port) => new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
    async function body(req) {
        if (!(req.headers['content-type'] ?? '').includes('application/json'))
            throw new HttpError(415, 'Send JSON.');
        let size = 0;
        const chunks = [];
        for await (const c of req) {
            size += c.length;
            if (size > 2_000_000)
                throw new HttpError(413, 'Too large.');
            chunks.push(c);
        }
        const text = Buffer.concat(chunks).toString('utf8');
        if (!text)
            return {};
        try {
            return JSON.parse(text);
        }
        catch {
            throw new HttpError(400, 'Invalid JSON.');
        }
    }
    function json(res, status, data) {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(data));
    }
    function serveStatic(res, pathname) {
        const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
        const file = normPath(join(WEB_ROOT, rel));
        if (!file.startsWith(WEB_ROOT) || !existsSync(file) || !statSync(file).isFile())
            return json(res, 404, { error: 'Not found.' });
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        res.end(readFileSync(file));
    }
    const server = createServer(async (req, res) => {
        try {
            const port = server.address()?.port ?? opts.port;
            // Only this machine's browser and hooks: blocks DNS rebinding and cross-site requests.
            if (!allowedHosts(port).has(String(req.headers.host)))
                throw new HttpError(403, 'Forbidden host.');
            const origin = req.headers.origin;
            if (origin && !allowedHosts(port).has(origin.replace(/^https?:\/\//, '')))
                throw new HttpError(403, 'Forbidden origin.');
            const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
            const path = url.pathname;
            const method = req.method ?? 'GET';
            const parts = path.split('/').filter(Boolean);
            if (method === 'GET' && !path.startsWith('/api/'))
                return serveStatic(res, path);
            if (method === 'POST' && path === '/api/hook') {
                const e = store.ingest(await body(req));
                return json(res, 200, { ok: true, id: e?.id ?? null });
            }
            if (method === 'GET' && path === '/api/stream') {
                res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
                res.write(': devcrew\n\n');
                clients.add(res);
                const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
                req.on('close', () => {
                    clearInterval(ping);
                    clients.delete(res);
                });
                return;
            }
            if (method === 'GET' && path === '/api/state') {
                const list = projects();
                return json(res, 200, {
                    projects: list,
                    boards: Object.fromEntries(list.map((p) => [p.id, safeBoard(p.path)])),
                    roles: Object.fromEntries(list.map((p) => [p.id, loadRoles(p.path).map(({ prompt: _p, ...r }) => r)])),
                    defaultRoles: loadRoles().map(({ prompt: _p, ...r }) => r),
                    sessions: store.recentSessions(),
                    events: store.recentEvents(500),
                    runs: orchestrator.listRuns(),
                    approvals: orchestrator.listApprovals(),
                    columns: COLUMNS,
                });
            }
            if (parts[0] === 'api' && parts[1] === 'projects' && parts[2]) {
                const p = byId(parts[2]);
                const sub = parts.slice(3);
                if (method === 'GET' && sub[0] === 'board')
                    return json(res, 200, safeBoard(p.path));
                if (method === 'POST' && sub[0] === 'cards' && sub.length === 1)
                    return json(res, 201, createCard(p.path, await body(req)));
                if (sub[0] === 'cards' && sub[1]) {
                    const cid = decodeURIComponent(sub[1]);
                    if (method === 'PATCH' && sub.length === 2)
                        return json(res, 200, updateCard(p.path, cid, await body(req)));
                    if (method === 'DELETE' && sub.length === 2) {
                        deleteCard(p.path, cid);
                        return json(res, 200, { ok: true });
                    }
                    if (method === 'POST' && sub[2] === 'comments') {
                        const b = await body(req);
                        return json(res, 201, commentCard(p.path, cid, b.author || 'human', String(b.text ?? '')));
                    }
                    if (method === 'POST' && sub[2] === 'run') {
                        const b = await body(req);
                        if (orchestrator.busy(p.path, cid))
                            throw new HttpError(409, 'A run is already working on this card.');
                        if (b.pipeline)
                            orchestrator.pipeline(p.path, cid).catch(() => { });
                        else
                            orchestrator.runRole(p.path, String(b.role), { card: cid, note: b.note }).catch(() => { });
                        return json(res, 202, { ok: true });
                    }
                }
                if (method === 'POST' && sub[0] === 'ask') {
                    const b = await body(req);
                    if (!String(b.prompt ?? '').trim())
                        throw new HttpError(400, 'Write a request.');
                    orchestrator.runRole(p.path, String(b.role || 'po'), { request: b.prompt }).catch(() => { });
                    return json(res, 202, { ok: true });
                }
            }
            if (method === 'POST' && parts[1] === 'runs' && parts[3] === 'stop')
                return json(res, 200, { ok: orchestrator.stop(parts[2]) });
            if (method === 'POST' && parts[1] === 'approvals' && parts[2]) {
                const b = await body(req);
                return json(res, 200, { ok: orchestrator.decide(parts[2], !!b.allow, b.note) });
            }
            if (method === 'POST' && path === '/api/projects') {
                const b = await body(req);
                const abs = resolve(String(b.path ?? ''));
                if (!existsSync(join(projectDir(abs), 'roles')))
                    throw new HttpError(400, 'That folder has no .devcrew. Run `devcrew init` in it first.');
                const entry = registerProject(abs, b.name);
                watchBoard(entry);
                broadcast('projects', projects());
                return json(res, 201, entry);
            }
            throw new HttpError(404, 'Not found.');
        }
        catch (e) {
            if (res.headersSent)
                return res.end();
            if (e instanceof HttpError)
                return json(res, e.status, { error: e.message });
            if (e instanceof BoardError)
                return json(res, 400, { error: e.message });
            return json(res, 500, { error: e instanceof Error ? e.message : String(e) });
        }
    });
    return new Promise((ok, fail) => {
        server.once('error', fail);
        server.listen(opts.port, host, () => {
            const port = server.address().port;
            ok({
                url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`,
                store,
                orchestrator,
                close: () => new Promise((done) => {
                    for (const c of clients)
                        c.end();
                    for (const w of watchers.values())
                        w.close();
                    server.close(() => done());
                }),
            });
        });
    });
}
function safeBoard(path) {
    try {
        return readBoard(path);
    }
    catch (e) {
        return { version: 1, next: 1, cards: [], error: e instanceof Error ? e.message : String(e) };
    }
}
