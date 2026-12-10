import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { TEMPLATES, VERSION } from '../src/paths.js';
import { compareVersions } from '../src/daemon.js';
import { hostAllowed, startServer } from '../src/server/http.js';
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
describe('events with their card, instances and finished turns', () => {
  it('logs and sends each event with its card, lists instances and sends the finished turn', async () => {
    const ctrl = new AbortController();
    const stream = await call('/api/stream', { signal: ctrl.signal });
    const reader = stream.body!.getReader();
    let text = '';
    const pump = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          text += new TextDecoder().decode(value);
        }
      } catch {}
    })();
    const c = (data: Record<string, unknown>) => post('/api/hook', { tool: 'claude', projectDir: project, data: { session_id: 'turn1', cwd: project, ...data } });
    await c({ hook_event_name: 'UserPromptSubmit', prompt: 'Make the menu faster' });
    await c({ hook_event_name: 'SubagentStart', agent_id: 'dev-a', agent_type: 'dev' });
    await c({ hook_event_name: 'SubagentStart', agent_id: 'dev-b', agent_type: 'dev' });
    await c({ hook_event_name: 'PostToolUse', agent_id: 'dev-a', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: 'menu.js' } });
    let state = await (await call('/api/state')).json();
    const sess = state.sessions.find((x: any) => x.key === 'claude:turn1');
    expect(sess.agents.map((a: any) => [a.id, a.card, a.last ?? null])).toEqual([
      ['dev-a', 'C-001', 'Edit menu.js'],
      ['dev-b', 'C-001', null],
    ]);
    await c({ hook_event_name: 'SubagentStop', agent_id: 'dev-a', agent_type: 'dev', last_assistant_message: 'done' });
    await c({ hook_event_name: 'SubagentStop', agent_id: 'dev-b', agent_type: 'dev', last_assistant_message: 'done' });
    await c({ hook_event_name: 'SubagentStart', agent_id: 'qa-a', agent_type: 'qa' });
    await c({ hook_event_name: 'SubagentStop', agent_id: 'qa-a', agent_type: 'qa', last_assistant_message: 'ok\nVERDICT: pass' });
    await c({ hook_event_name: 'Stop' });
    for (let i = 0; i < 40 && !text.includes('event: turn'); i++) await new Promise((r) => setTimeout(r, 25));
    ctrl.abort();
    await pump;
    const logged = readFileSync(join(home, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.session === 'turn1');
    // The start that creates the card already carries it; the verdict that closes it says so once.
    expect(logged.find((e) => e.kind === 'subagent.start').card).toBe('C-001');
    expect(logged.filter((e) => e.kind === 'subagent.start' || e.kind === 'file.edit').every((e) => e.card === 'C-001')).toBe(true);
    expect(logged.find((e) => e.kind === 'subagent.stop' && e.agent === 'qa-a')).toMatchObject({ card: 'C-001', column: 'done' });
    expect(logged.find((e) => e.kind === 'stop').card).toBeUndefined();
    const sent = text.split('\n\n').filter((m) => m.startsWith('event: crew')).map((m) => JSON.parse(m.slice(m.indexOf('data: ') + 6))).filter((e) => e.session === 'turn1');
    expect(sent.find((e) => e.kind === 'file.edit')).toMatchObject({ card: 'C-001', agent: 'dev-a' });
    const turnMsg = text.split('\n\n').find((m) => m.startsWith('event: turn'));
    expect(turnMsg).toBeTruthy();
    const turn = JSON.parse(turnMsg!.slice(turnMsg!.indexOf('data: ') + 6));
    expect(turn).toMatchObject({ key: 'claude:turn1', roles: ['dev', 'qa'], runs: { dev: 2, qa: 1 }, cards: ['C-001'], counts: { commands: 0, edits: 1, errors: 0 } });
    expect(turn.milestones.some((m: any) => m.kind === 'card' && m.title === 'C-001 → done')).toBe(true);
    state = await (await call('/api/state')).json();
    expect(state.turns.at(-1)).toMatchObject({ key: 'claude:turn1' });
    expect(state.sessions.find((x: any) => x.key === 'claude:turn1').agents).toEqual([]);
  });
});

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
    const page = await call('/');
    expect(page.headers.get('content-type')).toMatch(/text\/html/);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    const state = await (await call('/api/state')).json();
    expect(state.projects.map((p: any) => p.path)).toEqual([project]);
    expect(state.defaultRoles.map((r: any) => r.id)).toEqual(['po', 'tech-lead', 'designer', 'dev', 'security', 'qa', 'coordinator']);
  });

  it('serves every asset the dashboard references, with its content type', async () => {
    const types: Record<string, RegExp> = { '.js': /^text\/javascript/, '.css': /^text\/css/, '.woff2': /^font\/woff2/, '.svg': /^image\/svg\+xml/, '.txt': /^text\/plain/ };
    const html = await (await call('/')).text();
    // No inline scripts: the page loads one module, which imports the rest.
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toContain('app.js');
    const seen = new Set<string>();
    const queue = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    while (queue.length) {
      const url = queue.shift()!;
      if (seen.has(url) || url === '/') continue;
      seen.add(url);
      const res = await call(url);
      const ext = url.slice(url.lastIndexOf('.'));
      expect(res.status, url).toBe(200);
      expect(res.headers.get('content-type'), url).toMatch(types[ext]);
      if (ext === '.js') {
        const code = await res.text();
        const dir = url.slice(0, url.lastIndexOf('/') + 1);
        for (const m of code.matchAll(/(?:import|from)\s*\(?\s*'(\.\/[^']+)'/g)) queue.push(dir + m[1].slice(2));
      }
      if (ext === '.css') for (const m of (await res.text()).matchAll(/url\('?(\/[^')]+)'?\)/g)) queue.push(m[1]);
    }
    for (const want of ['/js/main.js', '/js/model.js', '/js/view.js', '/js/floor.js', '/js/demo.js', '/style.css', '/favicon.svg', '/fonts/space-grotesk-latin-400-normal.woff2', '/fonts/jetbrains-mono-latin-700-normal.woff2']) expect(seen, want).toContain(want);
    expect((await call('/fonts/LICENSE-space-grotesk.txt')).status).toBe(200);
    expect((await call('/fonts/LICENSE-jetbrains-mono.txt')).status).toBe(200);
    expect((await call('/app.js')).status).toBe(404);
    expect((await call('/js/../../package.json')).status).toBe(404);
    expect((await call('/%2e%2e/package.json')).status).toBe(404);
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

  it('allows loopback Host headers with or without the port', () => {
    expect(hostAllowed(`127.0.0.1:${port}`, port)).toBe(true);
    expect(hostAllowed('127.0.0.1', port)).toBe(true);
    expect(hostAllowed(`localhost:${port}`, port)).toBe(true);
    expect(hostAllowed('localhost', port)).toBe(true);
    expect(hostAllowed(`[::1]:${port}`, port)).toBe(true);
    expect(hostAllowed('evil.example', port)).toBe(false);
    expect(hostAllowed(`127.0.0.1:${port + 1}`, port)).toBe(false);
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
