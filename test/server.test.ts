import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { TEMPLATES } from '../src/paths.js';
import { startServer } from '../src/server/http.js';
import { isolateHome, tempDir } from './helpers.js';

let server: Awaited<ReturnType<typeof startServer>>;
let project: string;
let home: string;
let port: number;

beforeAll(async () => {
  home = isolateHome();
  project = tempDir();
  init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
  server = await startServer({ port: 0 });
  port = Number(new URL(server.url).port);
});
afterAll(() => server.close());

const call = (path: string, init: RequestInit = {}) => fetch(`${server.url}${path}`, init);
const post = (path: string, body: unknown) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Runs the real hook script against the test server (async, so the server can answer). */
function hook(tool: string, data: unknown, env: Record<string, string> = {}): Promise<{ status: number | null; stdout: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(TEMPLATES, 'hook.mjs'), tool], {
      cwd: project,
      env: { ...process.env, DEVCREW_PORT: String(port), HOME: home, USERPROFILE: home, ...env },
    });
    let stdout = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.on('close', (status) => done({ status, stdout }));
    child.stdin.end(JSON.stringify(data));
  });
}

describe('server', () => {
  it('serves the dashboard and the state', async () => {
    expect((await call('/')).headers.get('content-type')).toMatch(/text\/html/);
    const state = await (await call('/api/state')).json();
    expect(state.projects.map((p: any) => p.path)).toEqual([project]);
    expect(state.defaultRoles.map((r: any) => r.id)).toEqual(['po', 'tech-lead', 'dev', 'qa']);
  });

  it('turns hook calls from each editor into events and sessions', async () => {
    const r = await hook('claude', { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'Fix the jump', cwd: project }, { CLAUDE_PROJECT_DIR: project });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    const c = await hook('cursor', { hook_event_name: 'subagentStart', conversation_id: 'c1', subagent_type: 'qa', workspace_roots: [project] });
    expect(c.stdout).toBe('{}');
    const state = await (await call('/api/state')).json();
    expect(state.events.map((e: any) => `${e.source}:${e.kind}`)).toEqual(expect.arrayContaining(['claude:prompt', 'cursor:subagent.start']));
    expect(state.sessions.find((s: any) => s.key === 'cursor:c1').active).toEqual(['qa']);
    expect(state.events.find((e: any) => e.kind === 'prompt').project).toBe(project);
  });

  it('drops hook copies of dashboard runs', async () => {
    const res = await post('/api/hook', { tool: 'claude', run: 'r1', data: { hook_event_name: 'Stop' } });
    expect(await res.json()).toEqual({ ok: true, id: null });
  });

  it('edits the board over the API', async () => {
    const pid = (await (await call('/api/state')).json()).projects[0].id;
    const created = await (await post(`/api/projects/${pid}/cards`, { title: 'From the dashboard' })).json();
    expect(created.id).toBe('C-001');
    const moved = await (await call(`/api/projects/${pid}/cards/C-001`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"status":"qa"}' })).json();
    expect(moved.status).toBe('qa');
    expect((await post(`/api/projects/${pid}/cards/C-001/comments`, { text: 'Looks good' })).status).toBe(201);
    expect((await post(`/api/projects/${pid}/cards`, { title: '' })).status).toBe(400);
    expect((await post(`/api/projects/nope/cards`, { title: 'x' })).status).toBe(404);
  });

  it('refuses other hosts, other origins and non-JSON posts', async () => {
    expect((await call('/api/state', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await call('/api/hook', { method: 'POST', body: 'a=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(415);
  });
});

describe('hook script', () => {
  it('never fails and spools events when the server is down', () => {
    const r = spawnSync(process.execPath, [join(TEMPLATES, 'hook.mjs'), 'kiro'], {
      input: '{"hook_event_name":"Stop","session_id":"k"}',
      env: { ...process.env, DEVCREW_PORT: '1', HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    const spool = join(home, 'spool.jsonl'); // DEVCREW_HOME is set by isolateHome()
    expect(existsSync(spool)).toBe(true);
    expect(JSON.parse(readFileSync(spool, 'utf8').trim().split('\n').pop()!)).toMatchObject({ tool: 'kiro', data: { session_id: 'k' } });
  });
});
