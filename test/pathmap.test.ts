import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type PathCtx, canonicalPath, foreignPrefixes, hostCtx, isWindowsPath, pathInside, pathKey, relativeTo, samePath, toHostPath, wslHint } from '../src/pathmap.js';
const wsl: PathCtx = { platform: 'linux', mountRoot: '/mnt', distro: 'Ubuntu', wsl: true, exists: (p) => p === '/mnt/c' || p === '/mnt/d' };
const noMount: PathCtx = { ...wsl, exists: () => false };
const plain: PathCtx = { platform: 'linux', mountRoot: '/mnt', distro: null, wsl: false, exists: () => false };
const mac: PathCtx = { ...plain, platform: 'darwin' };
const win: PathCtx = { platform: 'win32', mountRoot: '/mnt', distro: null, wsl: false, exists: () => true };
const winHook = (distro: string): PathCtx => ({ ...win, hookDistro: distro });
describe('toHostPath', () => {
  const rows: [string, PathCtx, string, string][] = [
    ['drive, backslashes', wsl, 'C:\\Users\\x', '/mnt/c/Users/x'],
    ['drive, forward slashes', wsl, 'C:/Users/x', '/mnt/c/Users/x'],
    ['lowercase drive (Antigravity)', wsl, 'c:\\Users\\user\\proj\\agy', '/mnt/c/Users/user/proj/agy'],
    ['mixed separators', wsl, 'C:\\Users/x\\proj', '/mnt/c/Users/x/proj'],
    ['trailing backslash', wsl, 'C:\\Users\\x\\', '/mnt/c/Users/x'],
    ['drive root', wsl, 'C:\\', '/mnt/c'],
    ['bare drive', wsl, 'D:', '/mnt/d'],
    ['long path prefix', wsl, '\\\\?\\C:\\Users\\x', '/mnt/c/Users/x'],
    ['drive not mounted: left alone', wsl, 'E:\\data', 'E:\\data'],
    ['no /mnt/c at all: left alone', noMount, 'C:\\Users\\x', 'C:\\Users\\x'],
    ['wsl.localhost UNC', wsl, '\\\\wsl.localhost\\Ubuntu\\home\\x', '/home/x'],
    ['wsl$ UNC', wsl, '\\\\wsl$\\Ubuntu\\home\\x\\', '/home/x'],
    ['wsl UNC, other case of the distro', wsl, '\\\\wsl.localhost\\ubuntu\\home\\x', '/home/x'],
    ['wsl UNC, forward slashes', wsl, '//wsl.localhost/Ubuntu/home/x', '/home/x'],
    ['wsl UNC of another distro: left alone', wsl, '\\\\wsl.localhost\\Debian\\home\\x', '\\\\wsl.localhost\\Debian\\home\\x'],
    ['wsl UNC root', wsl, '\\\\wsl.localhost\\Ubuntu', '/'],
    ['plain POSIX path', wsl, '/home/x/proj', '/home/x/proj'],
    ['/mnt/c path in WSL', wsl, '/mnt/c/Users/x', '/mnt/c/Users/x'],
    ['Linux, drive path', plain, 'C:\\Users\\x', 'C:\\Users\\x'],
    ['macOS, POSIX path', mac, '/Users/x/proj/', '/Users/x/proj/'],
    ['macOS, relative path', mac, 'src/a.ts', 'src/a.ts'],
    ['Windows server, /mnt/c', win, '/mnt/c/Users/x', 'C:\\Users\\x'],
    ['Windows server, /mnt/d root', win, '/mnt/d', 'D:\\'],
    ['Windows server, drive path unchanged', win, 'c:\\Users\\x', 'c:\\Users\\x'],
    ['Windows server, UNC unchanged', win, '\\\\wsl.localhost\\Ubuntu\\home\\x', '\\\\wsl.localhost\\Ubuntu\\home\\x'],
    ['Windows server, /home from WSL hook with distro', winHook('Ubuntu'), '/home/x/proj', '\\\\wsl.localhost\\Ubuntu\\home\\x\\proj'],
    ['Windows server, /home without distro', win, '/home/x', '/home/x'],
    ['Windows server, /mnt/c from WSL hook', winHook('Ubuntu'), '/mnt/c/p', 'C:\\p'],
  ];
  it.each(rows)('%s', (_n, ctx, input, expected) => expect(toHostPath(input, ctx)).toBe(expected));
  it('passes non-strings through', () => {
    expect(toHostPath(undefined, wsl)).toBeUndefined();
    expect(toHostPath('', wsl)).toBe('');
  });
});
describe('canonicalPath / pathKey / samePath', () => {
  it.each([
    [wsl, 'C:\\p\\', '/mnt/c/p'],
    [wsl, '/mnt/c/p/', '/mnt/c/p'],
    [wsl, '/home/x/./a/../p/', '/home/x/p'],
    [plain, '/srv/p//', '/srv/p'],
    [plain, 'C:\\p\\', 'C:\\p'],
    [win, '/mnt/c/p/', 'C:\\p'],
    [win, 'C:/p/q/', 'C:\\p\\q'],
    [win, '\\\\wsl.localhost\\Ubuntu\\home\\x\\', '\\\\wsl.localhost\\Ubuntu\\home\\x'],
  ] as [PathCtx, string, string][])('canonical %#', (ctx, input, expected) => expect(canonicalPath(input, ctx)).toBe(expected));
  it.each([
    [wsl, 'C:\\Users\\X\\P', '/mnt/c/users/x/p', true],
    [wsl, 'c:/users/x/p/', 'C:\\Users\\x\\p', true],
    [wsl, '/home/x/p', '/home/X/p', false],
    [wsl, '\\\\wsl.localhost\\Ubuntu\\home\\x\\p', '/home/x/p', true],
    [wsl, '/home/x/p', '/home/x/p/', true],
    [plain, '/Users/x/p', '/users/x/p', false],
    [plain, 'C:\\p', 'c:/P', true],
    [win, 'C:\\p', 'c:/P/', true],
    [win, '/mnt/c/p', 'c:\\p', true],
    [win, '\\\\wsl.localhost\\Ubuntu\\home\\x', '\\\\WSL.LOCALHOST\\ubuntu\\HOME\\x', true],
    [win, 'C:\\p', 'D:\\p', false],
  ] as [PathCtx, string, string, boolean][])('same %#', (ctx, a, b, same) => expect(samePath(a, b, ctx)).toBe(same));
  it('keys keep case on POSIX paths outside Windows mounts', () => expect(pathKey('/Home/X', wsl)).toBe('/Home/X'));
});
describe('pathInside / relativeTo', () => {
  it.each([
    [wsl, 'C:\\Users\\x\\p\\src\\a.ts', '/mnt/c/Users/x/p', 'src/a.ts'],
    [wsl, '/mnt/c/Users/x/p/src/a.ts', 'c:\\users\\x\\p', 'src/a.ts'],
    [wsl, '/home/x/p/a.ts', '/home/x/p/', 'a.ts'],
    [plain, '/home/x/p/a/b.ts', '/home/x/p', 'a/b.ts'],
    [win, 'C:\\p\\src\\a.ts', 'c:\\p', 'src/a.ts'],
    [win, '/mnt/c/p/src/a.ts', 'C:\\p', 'src/a.ts'],
    [wsl, '/home/x/p2/a.ts', '/home/x/p', null],
    [wsl, '/home/x/p', '/home/x/p', null],
    [wsl, 'src/a.ts', '/home/x/p', null],
  ] as [PathCtx, string, string, string | null][])('relativeTo %#', (ctx, file, project, expected) => expect(relativeTo(project, file, ctx)).toBe(expected));
  it('pathInside needs a separator boundary', () => {
    expect(pathInside('/home/x/p2', '/home/x/p', wsl)).toBe(false);
    expect(pathInside('/home/x/p', '/home/x/p', wsl)).toBe(true);
    expect(pathInside('C:\\p\\a', 'c:\\p', win)).toBe(true);
    expect(pathInside('C:\\pp', 'c:\\p', win)).toBe(false);
  });
});
describe('helpers', () => {
  it('recognizes Windows paths', () => {
    for (const p of ['C:\\x', 'c:/x', 'C:', '\\\\srv\\share', '\\\\wsl$\\Ubuntu\\x', '//wsl.localhost/Ubuntu/x']) expect(isWindowsPath(p)).toBe(true);
    for (const p of ['/x', 'x/y', '', 'cc:\\x']) expect(isWindowsPath(p)).toBe(false);
  });
  it('lists the other spellings of a project', () => {
    expect(foreignPrefixes('/mnt/c/Users/x/p', wsl)).toEqual(expect.arrayContaining(['C:\\Users\\x\\p\\', 'c:/Users/x/p/']));
    expect(foreignPrefixes('/home/x/p', wsl)).toEqual(['\\\\wsl.localhost\\Ubuntu\\home\\x\\p\\', '\\\\wsl$\\Ubuntu\\home\\x\\p\\']);
    expect(foreignPrefixes('C:\\p', win)).toEqual(['/mnt/c/p/']);
    expect(foreignPrefixes('/home/x/p', plain)).toEqual([]);
  });
  it('prints the WSL hint only inside WSL', () => {
    expect(wslHint(4747, wsl)).toBe('Running inside WSL (Ubuntu). Windows can open it at http://127.0.0.1:4747');
    expect(wslHint(4747, plain)).toBeNull();
  });
  it('reads the mount point from DEVCREW_WSL_MOUNT', () => {
    process.env.DEVCREW_WSL_MOUNT = '/tmp/fake-mnt/';
    try {
      expect(hostCtx().mountRoot).toBe('/tmp/fake-mnt');
    } finally {
      delete process.env.DEVCREW_WSL_MOUNT;
    }
  });
});
describe('paths in the real Codex and Antigravity captures', () => {
  const fx = (f: string) => readFileSync(new URL(`./fixtures/real/${f}`, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  it('are Windows paths that map to /mnt/c and agree despite the drive letter case', () => {
    const codex = fx('codex-hooks.jsonl').map((d) => d.cwd).filter(Boolean);
    const agy = fx('agy-hooks.jsonl').flatMap((d) => [d.cwd, ...(d.workspacePaths ?? [])]).filter(Boolean);
    expect(codex.length).toBeGreaterThan(0);
    expect(agy.length).toBeGreaterThan(0);
    for (const p of [...codex, ...agy]) {
      expect(isWindowsPath(p)).toBe(true);
      expect(toHostPath(p, wsl)).toMatch(/^\/mnt\/c\/Users\/user\/proj\//);
    }
    expect(samePath('c:\\Users\\user\\proj\\agy', 'C:\\Users\\user\\proj\\agy', win)).toBe(true);
  });
});
