import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { type PathCtx } from '../src/pathmap.js';
import { findProject, listProjects, registerProject, setArchived, unregisterProject } from '../src/registry.js';
import { Store } from '../src/server/store.js';
import { TEMPLATES } from '../src/paths.js';
import { currentWindowsHome, drainWindowsSpools, windowsSpoolFiles } from '../src/spool.js';
import { isolateHome, tempDir } from './helpers.js';
// A fake "/mnt": <mnt>/c/Users/me/proj is what Windows calls C:\Users\me\proj.
let mnt: string;
let proj: string;
let home: string;
const win = 'C:\\Users\\me\\proj';
beforeAll(() => {
  home = isolateHome();
  mnt = tempDir('devcrew-mnt-');
  proj = join(mnt, 'c', 'Users', 'me', 'proj');
  mkdirSync(join(proj, 'src'), { recursive: true });
  init(proj, { mcp: { command: 'devcrew', args: ['mcp'] } });
  process.env.DEVCREW_WSL_MOUNT = mnt;
});
afterAll(() => {
  delete process.env.DEVCREW_WSL_MOUNT;
});
describe('registry with Windows-form paths', () => {
  it('keeps one entry for C:\\… and /mnt/c/…', () => {
    const a = registerProject(win);
    const b = registerProject(proj + '/');
    expect(a.path).toBe(proj);
    expect(b.path).toBe(proj);
    expect(b.id).toBe(a.id);
    expect(listProjects().filter((p) => p.path === proj)).toHaveLength(1);
  });
  it('finds the project from a Windows path, a UNC-less subfolder and a mixed-slash path', () => {
    expect(findProject(win)).toBe(proj);
    expect(findProject('C:/Users/me/proj/src')).toBe(proj);
    expect(findProject('C:\\Users\\me\\proj\\src\\')).toBe(proj);
  });
  it('does not guess for a Windows path that has no mount here', () => {
    expect(findProject('E:\\nowhere\\p')).toBeNull();
  });
  it('archives and unregisters by any spelling', () => {
    expect(setArchived('C:\\Users\\me\\proj', true)?.archived).toBe(true);
    expect(listProjects().find((p) => p.path === proj)?.archived).toBe(true);
    setArchived('c:/Users/me/proj', false);
    unregisterProject(win);
    expect(listProjects().some((p) => p.path === proj)).toBe(false);
  });
});
describe('events with Windows-form paths', () => {
  const claude = (data: object, extra: object = {}) => ({ tool: 'claude', at: Date.now(), cwd: 'C:\\Users\\me', host: { platform: 'win32', distro: null }, data: { session_id: 's1', ...data }, ...extra });
  it('resolves the project and shortens the file', () => {
    const store = new Store(tempDir('devcrew-store-'));
    const e = store.ingest(claude({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: `${win}\\src\\a.ts` }, cwd: win }));
    expect(e?.project).toBe(proj);
    expect(e?.file).toBe('src/a.ts');
    expect(e?.title).not.toContain('Users');
  });
  it('uses the workspace cwd (lowercase drive) when no path is touched', () => {
    const store = new Store(tempDir('devcrew-store-'));
    const e = store.ingest(claude({ hook_event_name: 'UserPromptSubmit', prompt: 'hi', cwd: 'C:\\Users\\me\\proj' }));
    expect(e?.project).toBe(proj);
  });
  it('accepts envelopes from hooks without the host field', () => {
    const store = new Store(tempDir('devcrew-store-'));
    const e = store.ingest({ tool: 'claude', cwd: proj, data: { hook_event_name: 'UserPromptSubmit', session_id: 's2', prompt: 'x', cwd: proj } });
    expect(e?.project).toBe(proj);
  });
  it('shows a Windows-form project path in a command as relative', () => {
    const store = new Store(tempDir('devcrew-store-'));
    const e = store.ingest(claude({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: `type ${win}\\README.md`, cwd: win }, cwd: win }));
    expect(e?.title).toBe('type README.md');
  });
  it('does not crash on a source it has no adapter for yet', () => {
    const store = new Store(tempDir('devcrew-store-'));
    expect(() => store.ingest({ tool: 'codex', cwd: win, data: { hook_event_name: 'SessionStart', cwd: win, session_id: 'c1' } })).not.toThrow();
  });
});
describe('Windows spool seen from WSL', () => {
  const ctx = (extra: Partial<PathCtx> = {}): PathCtx => ({ platform: 'linux', mountRoot: mnt, distro: 'Ubuntu', wsl: true, exists: () => true, runCmd: () => 'C:\\Users\\me\r\n', ...extra });
  const dirOf = (u: string) => join(mnt, 'c', 'Users', u, '.devcrew');
  const spool = (u: string) => join(dirOf(u), 'spool.jsonl');
  const put = (u: string, text: string) => {
    mkdirSync(dirOf(u), { recursive: true });
    writeFileSync(spool(u), text);
  };
  it('resolves the current Windows user once and ignores CR/LF; null when it cannot', () => {
    expect(currentWindowsHome(ctx())).toBe(join(mnt, 'c', 'Users', 'me'));
    expect(currentWindowsHome(ctx({ runCmd: () => null }))).toBeNull();
    expect(currentWindowsHome(ctx({ runCmd: () => '%USERPROFILE%\r\n' }))).toBeNull();
    expect(currentWindowsHome(ctx({ runCmd: () => { throw new Error('no cmd.exe'); } }))).toBeNull();
    expect(currentWindowsHome(ctx({ wsl: false }))).toBeNull();
    expect(currentWindowsHome(ctx({ platform: 'win32' }))).toBeNull();
  });
  it('drains only the current user\'s spool, once', () => {
    for (const u of ['me', 'other', 'Public']) put(u, `{"tool":"claude","u":"${u}"}\n{"tool":"cursor","u":"${u}"}\n`);
    expect(windowsSpoolFiles(ctx()).map((f) => f.split('/').at(-3))).toEqual(['me']);
    const lines = drainWindowsSpools(ctx());
    expect(lines).toHaveLength(2);
    expect(existsSync(spool('me'))).toBe(false);
    expect(existsSync(spool('other'))).toBe(true);
    expect(existsSync(spool('Public'))).toBe(true);
    expect(drainWindowsSpools(ctx())).toEqual([]);
  });
  it('drains nothing when the current user cannot be resolved', () => {
    put('me', '{"a":1}\n');
    expect(drainWindowsSpools(ctx({ runCmd: () => null }))).toEqual([]);
    expect(existsSync(spool('me'))).toBe(true);
    rmSync(spool('me'));
  });
  it('skips a line over 256 KB and keeps what is past the 5000-line cap in the spool', () => {
    const lines = Array.from({ length: 5003 }, (_, i) => `{"n":${i}}`);
    put('me', ['x'.repeat(300 * 1024), ...lines].join('\n') + '\n');
    const first = drainWindowsSpools(ctx());
    expect(first).toHaveLength(5000);
    expect(first[0]).toBe('{"n":0}');
    expect(readFileSync(spool('me'), 'utf8').trim().split('\n')).toEqual(['{"n":5000}', '{"n":5001}', '{"n":5002}']);
    expect(drainWindowsSpools(ctx())).toHaveLength(3);
    expect(existsSync(spool('me'))).toBe(false);
  });
  it('recovers a *.draining file a crashed server left, then deletes it', () => {
    mkdirSync(dirOf('me'), { recursive: true });
    const stale = join(dirOf('me'), 'spool.jsonl.99999999.draining');
    writeFileSync(stale, '{"stale":1}\n');
    expect(drainWindowsSpools(ctx())).toEqual(['{"stale":1}']);
    expect(existsSync(stale)).toBe(false);
  });
  it('does nothing outside WSL or without the mount', () => {
    put('me', '{"a":1}\n');
    expect(windowsSpoolFiles(ctx({ wsl: false }))).toEqual([]);
    expect(windowsSpoolFiles(ctx({ platform: 'win32' }))).toEqual([]);
    expect(windowsSpoolFiles(ctx({ mountRoot: join(mnt, 'missing') }))).toEqual([]);
    rmSync(spool('me'));
  });
});
describe('hook script', () => {
  const run = (data: object, env: Record<string, string> = {}) => {
    const dir = tempDir('devcrew-hookhome-');
    const r = spawnSync(process.execPath, [join(TEMPLATES, 'hook.mjs'), 'codex'], {
      input: JSON.stringify(data),
      env: { ...process.env, DEVCREW_HOME: dir, DEVCREW_PORT: '1', HOME: dir, USERPROFILE: dir, ...env },
      encoding: 'utf8',
    });
    const f = join(dir, 'spool.jsonl');
    return { r, body: existsSync(f) ? JSON.parse(readFileSync(f, 'utf8').trim().split('\n')[0]) : null };
  };
  it('reports where it ran, prints nothing and exits 0', () => {
    const { r, body } = run({ hook_event_name: 'SessionStart', cwd: proj });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe('');
    expect(body.host).toEqual({ platform: process.platform, distro: process.env.WSL_DISTRO_NAME || null });
  });
  it('carries the distro of a WSL hook', () => {
    expect(run({ cwd: proj }, { WSL_DISTRO_NAME: 'Ubuntu' }).body.host.distro).toBe('Ubuntu');
  });
  it('finds a devcrew project given as a \\\\wsl.localhost path (from Windows or WSL)', () => {
    const unc = '\\\\wsl.localhost\\Ubuntu' + proj.replace(/\//g, '\\');
    // On a POSIX machine the UNC path maps back to the local folder, so the project counts as devcrew's.
    expect(run({ cwd: unc }).body).not.toBeNull();
  });
  it('stays quiet for a Windows path with no counterpart here, without crashing', () => {
    const { r, body } = run({ cwd: 'Z:\\nowhere' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(body).toBeNull();
  });
  it('also reads Antigravity-style workspacePaths', () => {
    expect(run({ hookEventName: 'SessionStart', cwd: 'Z:\\x', workspacePaths: [proj] }).body).not.toBeNull();
  });
});
