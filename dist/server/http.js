import { existsSync, readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize as normPath, sep } from 'node:path';
import { COLUMNS, openCardOf, readBoard } from '../board.js';
import { loadConfig } from '../config.js';
import { VERSION, WEB_ROOT, projectDir } from '../paths.js';
import { PanelDuplicateTeamError, assignProjectToPanel, unassignProjectFromPanel, createPanel, deletePanel, renamePanel, ensurePanelsMigrated, listPanels, panelActivity, panelById, touchPanel, } from '../panels.js';
import { listEnvironments } from '../environments.js';
import { snapshotEnvironment } from '../environmentSnapshot.js';
import { isEphemeralTestProject, listProjects, registerProject, setArchived, unregisterProject } from '../registry.js';
import { CUSTOM_TEAM_TEMPLATE, listOfficialTeamRoleFilesEnriched, listPanelRoleFiles, savePanelRole, deletePanelRole, syncPanelToProjects, } from '../panelRoles.js';
import { loadTeamGuide } from '../teamGuide.js';
import { listTeamTemplates, teamTemplateDir } from '../teamTemplates.js';
import { hostCtx, isProbeable, samePath } from '../pathmap.js';
import { loadRoles } from '../roles.js';
import { RoleError, deleteRole, listRoleFiles, saveRole, syncRoles } from './rolesapi.js';
import { AutoBoard } from './autoboard.js';
import { Store } from './store.js';
import { Limits, claudeStatusLine, takeCodexLimitsChanged } from './usage.js';
/** Projects created on their own from hook payloads stop here; `devcrew init` still registers more. */
export const MAX_IMPLICIT_PROJECTS = 200;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
function parseHostHeader(header, defaultPort) {
    if (!header)
        return null;
    const raw = header.trim().toLowerCase();
    if (!raw)
        return null;
    if (raw.startsWith('[')) {
        const end = raw.indexOf(']');
        if (end < 0)
            return null;
        const name = raw.slice(0, end + 1);
        const tail = raw.slice(end + 1);
        const p = tail.startsWith(':') ? Number(tail.slice(1)) : defaultPort;
        if (!Number.isInteger(p) || p <= 0)
            return null;
        return { name, port: p };
    }
    const colon = raw.lastIndexOf(':');
    if (colon > 0 && raw.indexOf(':') === colon) {
        const p = Number(raw.slice(colon + 1));
        if (!Number.isInteger(p) || p <= 0)
            return null;
        return { name: raw.slice(0, colon), port: p };
    }
    return { name: raw, port: defaultPort };
}
/** Whether an HTTP Host (or Origin without scheme) is this loopback dashboard. */
export function hostAllowed(header, port) {
    const parsed = parseHostHeader(header, port);
    if (!parsed || parsed.port !== port)
        return false;
    return LOOPBACK.has(parsed.name);
}
function originAllowed(origin, port) {
    if (!origin)
        return true;
    const stripped = origin.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    return hostAllowed(stripped, port);
}
const capLogged = new Set();
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
};
/**
 * The dashboard's pages: scripts, styles, fonts and data only from this server, no inline scripts
 * and no framing. Inline styles stay allowed for the colour variables the views set per element.
 */
const STATIC_HEADERS = {
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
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
    const clients = new Set();
    const watchers = new Map();
    const broadcast = (type, data) => {
        const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
        for (const c of clients)
            c.write(msg);
    };
    ensurePanelsMigrated();
    const projects = () => listProjects().map((p) => {
        const c = loadConfig(p.path);
        return { ...p, name: c.name || p.name, panelId: c.panelId ?? null, teamTemplateId: c.teamTemplateId ?? null };
    });
    const panelsPayload = () => {
        const sessions = store.recentSessions();
        return listPanels().map((pan) => ({
            ...pan,
            active: panelActivity(pan, sessions),
        }));
    };
    const panelRolesPayload = () => Object.fromEntries(listPanels().map((p) => [
        p.id,
        p.teamTemplateId === CUSTOM_TEAM_TEMPLATE
            ? listPanelRoleFiles(p.id)
            : listOfficialTeamRoleFilesEnriched(p.teamTemplateId),
    ]));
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
    // Plan limits: Kiro is read from its settings file once a minute, Claude Code arrives with its status line.
    const limits = new Limits();
    const refreshLimits = (force = false) => limits
        .refresh(force)
        .then((changed) => changed && broadcast('limits', limits.get()))
        .catch(() => { });
    void refreshLimits(true);
    // Inside WSL, Windows hooks that found no server spool into the Windows home: pick those up too.
    if (hostCtx().wsl)
        setInterval(() => store.drainWindowsSpools(), 30_000).unref();
    const limitTimer = setInterval(() => void refreshLimits(), 60_000);
    limitTimer.unref();
    const autoboard = new AutoBoard(store.sessions.values(), { kiroModel: () => limits.get().kiro.model });
    /**
     * Boards read for the events' card, kept while the file is the same one: every write renames a
     * new file in (new inode), so a changed board is always read again.
     */
    const boards = new Map();
    const cachedBoard = (project) => {
        let sig;
        try {
            const st = statSync(join(projectDir(project), 'board.json'));
            sig = `${st.ino}:${st.mtimeMs}:${st.size}`;
        }
        catch {
            boards.delete(project);
            return null;
        }
        const hit = boards.get(project);
        if (hit?.sig === sig)
            return hit.board;
        try {
            const board = readBoard(project);
            boards.set(project, { sig, board });
            if (boards.size > 200)
                boards.delete(boards.keys().next().value);
            return board;
        }
        catch {
            return null;
        }
    };
    /** Sets the card the event's session works on (after the automatic board ran), or the one it just closed. */
    const cardOf = (e) => {
        if (!e.session)
            return;
        const key = `${e.source}:${e.session}`;
        const project = e.project ?? store.sessions.get(key)?.project;
        const board = project ? cachedBoard(project) : null;
        if (!board)
            return;
        let card = openCardOf(board, key);
        if (!card) {
            // Done or cancelled by this event: told once, with its new column.
            const seen = store.sessionCard(key);
            const prev = seen && board.cards.find((c) => c.id === seen.id);
            if (prev && prev.status !== seen.column)
                card = prev;
        }
        if (!card)
            return;
        e.card = card.id;
        e.column = card.status;
        store.noteCard(e);
    };
    store.on('turn', (t) => broadcast('turn', t));
    store.on('event', (e) => {
        // The board moves first, so the event (sent and logged after this) carries its card.
        if (e.session) {
            autoboard.handle(e, store.sessions.get(`${e.source}:${e.session}`));
            try {
                cardOf(e);
            }
            catch { }
        }
        broadcast('crew', e);
        if (e.project) {
            const pid = loadConfig(e.project).panelId;
            if (pid)
                touchPanel(pid);
        }
        // New projects join the dashboard on their first event: devcrew projects with their
        // team and board, other folders (seen through `devcrew watch`) with feed and sessions.
        const isNew = !!e.project && isProbeable(e.project) && existsSync(e.project) && !listProjects().some((p) => samePath(p.path, e.project));
        if (isNew && listProjects().length >= MAX_IMPLICIT_PROJECTS) {
            if (!capLogged.has(e.project)) {
                capLogged.add(e.project);
                console.warn(`devcrew: ${MAX_IMPLICIT_PROJECTS} projects are registered; not adding ${e.project} automatically (run \`devcrew init\` there, or archive/remove old projects).`);
            }
        }
        else if (isNew && !isEphemeralTestProject(e.project)) {
            watchBoard(registerProject(e.project));
            broadcast('projects', projects());
        }
        else if (e.project && e.kind !== 'usage' && listProjects().some((p) => samePath(p.path, e.project) && p.archived)) {
            // Something ran in an archived project: it comes back to the main view.
            setArchived(e.project, false);
            broadcast('projects', projects());
        }
    });
    const byId = (pid) => {
        const p = listProjects().find((x) => x.id === pid);
        if (!p)
            throw new HttpError(404, 'Unknown project.');
        return p;
    };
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
        // The version lets a hook notice that an older devcrew is still running after an update.
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-devcrew-version': VERSION });
        res.end(JSON.stringify(data));
    }
    function serveStatic(res, pathname) {
        const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
        let file;
        try {
            file = normPath(join(WEB_ROOT, decodeURIComponent(rel)));
        }
        catch {
            return json(res, 400, { error: 'Bad path.' });
        }
        // Files under web/ only, subfolders included (js/, fonts/).
        if (!file.startsWith(WEB_ROOT + sep) || !existsSync(file) || !statSync(file).isFile())
            return json(res, 404, { error: 'Not found.' });
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', ...STATIC_HEADERS });
        res.end(readFileSync(file));
    }
    const server = createServer(async (req, res) => {
        try {
            const port = server.address()?.port ?? opts.port;
            // Only this machine's browser and hooks: blocks DNS rebinding and cross-site requests.
            if (!hostAllowed(req.headers.host, port))
                throw new HttpError(403, 'Forbidden host.');
            if (!originAllowed(req.headers.origin, port))
                throw new HttpError(403, 'Forbidden origin.');
            const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
            const path = url.pathname;
            const method = req.method ?? 'GET';
            const parts = path.split('/').filter(Boolean);
            if (method === 'GET' && !path.startsWith('/api/'))
                return serveStatic(res, path);
            // Lets devcrew (the MCP server, the hooks, the CLI) see which version is running.
            if (method === 'GET' && path === '/api/health')
                return json(res, 200, { ok: true, version: VERSION, pid: process.pid, port });
            // A newer devcrew replacing this one, or `devcrew stop`. The custom header keeps web pages out.
            if (method === 'POST' && path === '/api/shutdown') {
                if (req.headers['x-devcrew'] !== 'shutdown' || req.headers.origin)
                    throw new HttpError(403, 'Forbidden.');
                json(res, 200, { ok: true });
                setTimeout(() => opts.onShutdown?.(), 50);
                return;
            }
            if (method === 'POST' && path === '/api/hook') {
                const env = await body(req);
                if (env?.tool === 'statusline') {
                    if (claudeStatusLine(env.data))
                        broadcast('limits', limits.get());
                    return json(res, 200, { ok: true });
                }
                const e = store.ingest(env);
                // Codex's plan limits come from the rollout files read while ingesting.
                if (takeCodexLimitsChanged())
                    broadcast('limits', limits.get());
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
                const liveSessions = store.recentSessions();
                const envs = listEnvironments();
                const environments = Object.fromEntries(envs.map((e) => [e.id, snapshotEnvironment(e, liveSessions)]));
                return json(res, 200, {
                    projects: list,
                    panels: panelsPayload(),
                    panelRoles: panelRolesPayload(),
                    teamTemplates: listTeamTemplates(),
                    boards: Object.fromEntries(list.map((p) => [p.id, safeBoard(p.path)])),
                    roles: Object.fromEntries(list.map((p) => [p.id, loadRoles(p.path).map(({ prompt: _p, ...r }) => r)])),
                    defaultRoles: loadRoles().map(({ prompt: _p, ...r }) => r),
                    sessions: liveSessions,
                    events: store.recentEvents(500),
                    turns: store.recentTurns(80),
                    columns: COLUMNS,
                    limits: limits.get(),
                    environments,
                });
            }
            if (method === 'GET' && parts[0] === 'api' && parts[1] === 'team-templates') {
                if (!parts[2])
                    return json(res, 200, { templates: listTeamTemplates() });
                if (parts[3] === 'roles' && !parts[4]) {
                    const roles = listOfficialTeamRoleFilesEnriched(parts[2]);
                    if (!roles.length)
                        throw new HttpError(404, 'Team template not found.');
                    return json(res, 200, { roles, template: true });
                }
                if (parts[3] === 'guide' && !parts[4]) {
                    const guide = loadTeamGuide(parts[2]);
                    if (!guide)
                        throw new HttpError(404, 'Team guide not found.');
                    return json(res, 200, { guide });
                }
            }
            if (parts[0] === 'api' && parts[1] === 'panels') {
                const write = method !== 'GET';
                if (write && req.headers['x-devcrew'] !== 'dashboard')
                    throw new HttpError(403, 'Forbidden.');
                if (method === 'GET' && !parts[2])
                    return json(res, 200, { panels: panelsPayload() });
                if (method === 'POST' && !parts[2]) {
                    const data = (await body(req));
                    const tid = String(data.teamTemplateId ?? '');
                    if (tid !== CUSTOM_TEAM_TEMPLATE && !teamTemplateDir(tid))
                        throw new HttpError(400, `Unknown team template: ${tid}`);
                    let panel;
                    try {
                        panel = createPanel(tid);
                    }
                    catch (e) {
                        if (e instanceof PanelDuplicateTeamError)
                            throw new HttpError(409, e.message);
                        throw e;
                    }
                    broadcast('panels', panelsPayload());
                    broadcast('panelRoles', panelRolesPayload());
                    return json(res, 201, { panel });
                }
                const pan = panelById(parts[2]);
                if (!pan)
                    throw new HttpError(404, 'Panel not found.');
                if (method === 'PATCH' && !parts[3]) {
                    const data = (await body(req));
                    const updated = renamePanel(pan.id, String(data.name ?? ''));
                    if (!updated)
                        throw new HttpError(400, 'Only custom panels can be renamed.');
                    broadcast('panels', panelsPayload());
                    return json(res, 200, { panel: updated });
                }
                if (method === 'DELETE' && !parts[3]) {
                    deletePanel(pan.id);
                    broadcast('panels', panelsPayload());
                    broadcast('panelRoles', panelRolesPayload());
                    return json(res, 200, { ok: true });
                }
                if (method === 'DELETE' && parts[3] === 'projects' && parts[4] && !parts[5]) {
                    const proj = projects().find((p) => p.id === parts[4]);
                    if (!proj)
                        throw new HttpError(404, 'Project not found.');
                    if (proj.panelId !== pan.id)
                        throw new HttpError(400, 'Project is not on this panel.');
                    unassignProjectFromPanel(proj.path);
                    broadcast('panels', panelsPayload());
                    broadcast('projects', projects());
                    return json(res, 200, { ok: true });
                }
                if (method === 'POST' && parts[3] === 'projects' && !parts[4]) {
                    const data = (await body(req));
                    const proj = projects().find((p) => p.id === data.projectId);
                    if (!proj)
                        throw new HttpError(404, 'Project not found.');
                    assignProjectToPanel(pan.id, proj.path);
                    broadcast('panels', panelsPayload());
                    broadcast('projects', projects());
                    return json(res, 200, { ok: true });
                }
                if (method === 'POST' && parts[3] === 'open' && !parts[4]) {
                    touchPanel(pan.id);
                    broadcast('panels', panelsPayload());
                    return json(res, 200, { ok: true });
                }
                if (parts[3] === 'roles' || parts[3] === 'sync') {
                    const official = pan.teamTemplateId !== CUSTOM_TEAM_TEMPLATE;
                    try {
                        if (method === 'GET' && parts[3] === 'roles' && !parts[4]) {
                            const roles = official
                                ? listOfficialTeamRoleFilesEnriched(pan.teamTemplateId)
                                : listPanelRoleFiles(pan.id);
                            return json(res, 200, { roles, template: official });
                        }
                        if (official)
                            throw new HttpError(403, 'Official team templates are read-only. Customize a custom panel instead.');
                        if (method === 'PUT' && parts[3] === 'roles' && parts[4] && !parts[5]) {
                            const role = savePanelRole(pan.id, decodeURIComponent(parts[4]), await body(req));
                            broadcast('panelRoles', panelRolesPayload());
                            return json(res, 200, { role });
                        }
                        if (method === 'DELETE' && parts[3] === 'roles' && parts[4] && !parts[5]) {
                            deletePanelRole(pan.id, decodeURIComponent(parts[4]));
                            broadcast('panelRoles', panelRolesPayload());
                            return json(res, 200, { ok: true });
                        }
                        if (method === 'POST' && parts[3] === 'sync' && !parts[4]) {
                            await body(req);
                            const out = syncPanelToProjects(pan);
                            broadcast('projects', projects());
                            broadcast('panelRoles', panelRolesPayload());
                            return json(res, 200, out);
                        }
                    }
                    catch (err) {
                        if (err instanceof RoleError)
                            throw new HttpError(400, err.message);
                        throw err;
                    }
                }
                throw new HttpError(404, 'Not found.');
            }
            // Settings > Roles: edits .devcrew/roles/*.md and runs `devcrew sync`, like the CLI. It never runs agents.
            // The custom header keeps other web pages out (they cannot send it without a CORS preflight, which this server refuses).
            if (parts[0] === 'api' && parts[1] === 'projects' && parts[2] && (parts[3] === 'roles' || parts[3] === 'sync')) {
                const p = byId(parts[2]);
                const write = method !== 'GET';
                if (write && req.headers['x-devcrew'] !== 'dashboard')
                    throw new HttpError(403, 'Forbidden.');
                try {
                    if (method === 'GET' && parts[3] === 'roles' && !parts[4])
                        return json(res, 200, { roles: listRoleFiles(p.path) });
                    if (method === 'PUT' && parts[3] === 'roles' && parts[4] && !parts[5]) {
                        const role = saveRole(p.path, decodeURIComponent(parts[4]), await body(req));
                        broadcast('projects', projects());
                        return json(res, 200, { role });
                    }
                    if (method === 'DELETE' && parts[3] === 'roles' && parts[4] && !parts[5]) {
                        deleteRole(p.path, decodeURIComponent(parts[4]));
                        broadcast('projects', projects());
                        return json(res, 200, { ok: true });
                    }
                    if (method === 'POST' && parts[3] === 'sync' && !parts[4]) {
                        await body(req);
                        const out = syncRoles(p.path);
                        broadcast('projects', projects());
                        return json(res, 200, out);
                    }
                }
                catch (err) {
                    if (err instanceof RoleError)
                        throw new HttpError(400, err.message);
                    throw err;
                }
                throw new HttpError(404, 'Not found.');
            }
            // The only changes the dashboard makes are to its own view: archive or remove a project.
            // Nothing in the project (code, board, editor files) is touched.
            if (method === 'POST' && parts[0] === 'api' && parts[1] === 'projects' && parts[2] && parts[3] === 'archive') {
                const p = byId(parts[2]);
                const { archived } = await body(req);
                setArchived(p.path, archived !== false);
                broadcast('projects', projects());
                return json(res, 200, { ok: true });
            }
            if (method === 'POST' && parts[0] === 'api' && parts[1] === 'projects' && parts[2] && parts[3] === 'remove') {
                const p = byId(parts[2]);
                await body(req);
                unregisterProject(p.path);
                store.forget(p.path);
                watchers.get(p.path)?.close();
                watchers.delete(p.path);
                broadcast('projects', projects());
                return json(res, 200, { ok: true });
            }
            if (method === 'GET' && parts[0] === 'api' && parts[1] === 'projects' && parts[2] && parts[3] === 'board') {
                return json(res, 200, safeBoard(byId(parts[2]).path));
            }
            throw new HttpError(404, 'Not found.');
        }
        catch (e) {
            if (res.headersSent)
                return res.end();
            if (e instanceof HttpError)
                return json(res, e.status, { error: e.message });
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
                close: () => new Promise((done) => {
                    for (const c of clients)
                        c.end();
                    for (const w of watchers.values())
                        w.close();
                    clearInterval(limitTimer);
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
