import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { TEMPLATES, VERSION } from '../src/paths.js';
import { compareVersions } from '../src/daemon.js';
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
    expect(state.defaultRoles.map((r: any) => r.id)).toEqual(['po', 'tech-lead', 'dev', 'security', 'qa', 'coordinator']);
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

  it('puts events from an editor opened on a parent folder in the right project', async () => {
    const parent = dirname(project);
    const cursor = (data: object) => post('/api/hook', { tool: 'cursor', data: { conversation_id: 'p1', workspace_roots: [parent], ...data } });
    await cursor({ hook_event_name: 'postToolUse', tool_name: 'Edit', tool_input: { file_path: join(project, 'src/a.js') } });
    await cursor({ hook_event_name: 'afterAgentResponse', text: 'done' });
    const state = await (await call('/api/state')).json();
    const mine = state.events.filter((e: any) => e.session === 'p1');
    expect(mine.map((e: any) => e.project)).toEqual([project, project]);
    expect(mine[0].file).toBe('src/a.js');
  });

  it('is read-only: no endpoint changes the board', async () => {
    const pid = (await (await call('/api/state')).json()).projects[0].id;
    expect((await call(`/api/projects/${pid}/board`)).status).toBe(200);
    expect((await post(`/api/projects/${pid}/cards`, { title: 'x' })).status).toBe(404);
    expect((await call(`/api/projects/${pid}/cards/C-001`, { method: 'DELETE' })).status).toBe(404);
  });

  it('refuses other hosts, other origins and non-JSON posts', async () => {
    expect((await call('/api/state', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await call('/api/hook', { method: 'POST', body: 'a=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(415);
  });
});

describe('running on its own', () => {
  it('says which devcrew is running, and only stops for devcrew itself', async () => {
    const h = await (await call('/api/health')).json();
    expect(h).toMatchObject({ ok: true, version: VERSION, pid: process.pid });
    expect((await call('/api/state')).headers.get('x-devcrew-version')).toBe(VERSION);
    expect((await call('/api/shutdown', { method: 'POST' })).status).toBe(403);
    expect((await call('/api/shutdown', { method: 'POST', headers: { 'x-devcrew': 'shutdown', origin: `http://127.0.0.1:${port}` } })).status).toBe(403);
    expect((await call('/api/shutdown', { method: 'POST', headers: { 'x-devcrew': 'shutdown' } })).status).toBe(200);
  });

  it('compares versions', () => {
    expect(compareVersions('0.7.0', '0.6.10')).toBe(1);
    expect(compareVersions('0.6.0', '0.6.0')).toBe(0);
    expect(compareVersions('0.0.0', '0.7.0')).toBe(-1);
  });
});

describe('hook script', () => {
  const run = (tool: string, data: object, env: Record<string, string> = {}, args: string[] = []) =>
    spawnSync(process.execPath, [join(TEMPLATES, 'hook.mjs'), tool, ...args], {
      input: JSON.stringify(data),
      env: { ...process.env, DEVCREW_PORT: '1', HOME: home, USERPROFILE: home, ...env },
      encoding: 'utf8',
    });
  const spooled = () => {
    const f = join(home, 'spool.jsonl');
    return existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').length : 0;
  };

  it('stays silent outside devcrew projects, unless devcrew watch is on', () => {
    const other = tempDir('other-');
    const before = spooled();
    expect(run('cursor', { hook_event_name: 'stop', workspace_roots: [other] }).stdout).toBe('{}');
    expect(spooled()).toBe(before);
    writeFileSync(join(home, 'watch-all'), '');
    run('cursor', { hook_event_name: 'stop', workspace_roots: [other] });
    expect(spooled()).toBe(before + 1);
    rmSync(join(home, 'watch-all'));
  });

  it('reports when the editor is opened on a folder that contains a devcrew project', () => {
    const before = spooled();
    run('cursor', { hook_event_name: 'stop', workspace_roots: [dirname(project)] });
    expect(spooled()).toBe(before + 1);
  });

  it('skips Claude Code hooks that Cursor runs, and user-level Claude hooks inside devcrew projects', () => {
    const before = spooled();
    run('claude', { hook_event_name: 'Stop', cwd: project }, { CURSOR_VERSION: '3.0', CLAUDE_PROJECT_DIR: project });
    run('claude', { hook_event_name: 'Stop', cwd: project }, { CLAUDE_PROJECT_DIR: project }, ['--global']);
    expect(spooled()).toBe(before);
  });

  it('forwards Kiro PreToolUse only for subagents', () => {
    const before = spooled();
    run('kiro', { hook_event_name: 'PreToolUse', session_id: 'k', cwd: project, tool_name: 'fs_write', tool_input: { path: 'a' } });
    expect(spooled()).toBe(before);
    run('kiro', { hook_event_name: 'PreToolUse', session_id: 'k', cwd: project, tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } });
    expect(spooled()).toBe(before + 1);
  });

  it('never fails and spools events when the server is down', () => {
    const r = spawnSync(process.execPath, [join(TEMPLATES, 'hook.mjs'), 'kiro'], {
      input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'k', cwd: project }),
      env: { ...process.env, DEVCREW_PORT: '1', HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    const spool = join(home, 'spool.jsonl'); // DEVCREW_HOME is set by isolateHome()
    expect(existsSync(spool)).toBe(true);
    expect(JSON.parse(readFileSync(spool, 'utf8').trim().split('\n').pop()!)).toMatchObject({ tool: 'kiro', data: { session_id: 'k' } });
  });

  it('starts the dashboard in the background when it is not running', async () => {
    const marker = join(home, 'started.txt');
    const fake = join(home, 'fake-cli.mjs');
    writeFileSync(fake, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' '));\n`);
    writeFileSync(join(home, 'launcher.json'), JSON.stringify({ node: process.execPath, cli: fake, version: VERSION }));
    rmSync(join(home, 'hook-start.lock'), { recursive: true, force: true });
    run('kiro', { hook_event_name: 'Stop', session_id: 'k2', cwd: project }, { DEVCREW_NO_AUTOSTART: '' });
    for (let i = 0; i < 30 && !existsSync(marker); i++) await new Promise((r) => setTimeout(r, 100));
    expect(readFileSync(marker, 'utf8')).toBe('serve --port 1');
  });
});
