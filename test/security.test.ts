import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { geminiHome, geminiMcpFile, removeAgyHooks, removeGeminiMcp, syncGeminiMcp } from '../src/adapters/antigravity.js';
import { codexAgent } from '../src/adapters/codex.js';
import { BoardError } from '../src/board.js';
import { Changes, atomicWrite, mergeJson, upsertBlock } from '../src/files.js';
import { init } from '../src/init.js';
import { pickProject } from '../src/mcp.js';
import { type PathCtx, isProbeable } from '../src/pathmap.js';
import { loadRoles, parseRole, takeRoleWarnings } from '../src/roles.js';
import { agySessionUsage, allowedTranscript, claudeRoots, claudeSessionUsage, codexSessionUsage, lastModel, mainModel } from '../src/server/usage.js';
import { removeProject } from '../src/uninstall.js';
import { isolateHome, tempDir } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

describe('atomicWrite', () => {
  it('uses a unique temp name and leaves none behind', () => {
    const dir = tempDir();
    atomicWrite(join(dir, 'a.json'), '1');
    atomicWrite(join(dir, 'a.json'), '2');
    expect(readdirSync(dir)).toEqual(['a.json']);
    expect(readFileSync(join(dir, 'a.json'), 'utf8')).toBe('2');
  });
  it('cleans its temp file when the rename fails', () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'target'));
    expect(() => atomicWrite(join(dir, 'target'), 'x')).toThrow();
    expect(readdirSync(dir)).toEqual(['target']);
  });
});

describe('global Antigravity MCP file', () => {
  beforeEach(() => void isolateHome());
  it('is not written through a symlinked file or config folder', () => {
    const home = tempDir();
    const real = tempDir();
    mkdirSync(join(home, 'a'), { recursive: true });
    symlinkSync(real, join(home, 'a', 'config'));
    const changes = new Changes(home);
    syncGeminiMcp(changes, [{ home: join(home, 'a'), launch: mcp, windows: false }]);
    expect(changes.list[0].result).toBe('skipped');
    expect(readdirSync(real)).toEqual([]);
    mkdirSync(join(home, 'b', 'config'), { recursive: true });
    writeFileSync(join(real, 'target.json'), '{}');
    symlinkSync(join(real, 'target.json'), geminiMcpFile(join(home, 'b')));
    const c2 = new Changes(home);
    syncGeminiMcp(c2, [{ home: join(home, 'b'), launch: mcp, windows: false }]);
    expect(c2.list[0].result).toBe('skipped');
    expect(readFileSync(join(real, 'target.json'), 'utf8')).toBe('{}');
  });
  it('uninstall leaves a devcrew entry that devcrew did not write', () => {
    const home = tempDir();
    mkdirSync(join(home, 'config'), { recursive: true });
    const file = geminiMcpFile(home);
    writeFileSync(file, JSON.stringify({ mcpServers: { devcrew: { command: 'python', args: ['mine.py'] } } }));
    const changes = new Changes(home);
    removeGeminiMcp(changes, [{ home, launch: mcp, windows: false }]);
    expect(changes.list[0].result).toBe('skipped');
    expect(json(file).mcpServers.devcrew.command).toBe('python');
    syncGeminiMcp(new Changes(home), [{ home, launch: mcp, windows: false }]);
    removeGeminiMcp(new Changes(home), [{ home, launch: mcp, windows: false }]);
    expect(json(file).mcpServers).toBeUndefined();
  });
  it('project uninstall keeps a user\'s own devcrew MCP entry', () => {
    const p = tempDir();
    init(p, { mcp, tools: ['claude'] });
    const file = join(p, '.mcp.json');
    writeFileSync(file, JSON.stringify({ mcpServers: { devcrew: { command: 'python', args: ['x.py'] } } }));
    removeProject(p);
    expect(json(file).mcpServers.devcrew.command).toBe('python');
  });
});

describe('MCP project argument', () => {
  beforeEach(() => void isolateHome());
  it('refuses a folder that is not a devcrew project and creates nothing in it', () => {
    const outside = tempDir();
    const other = tempDir();
    expect(() => pickProject(outside, other)).toThrow(BoardError);
    expect(() => pickProject(outside, other)).toThrow(`${other} is not a devcrew project`);
    expect(existsSync(join(other, '.devcrew'))).toBe(false);
    const p = tempDir();
    init(p, { mcp, tools: ['claude'] });
    expect(pickProject(outside, p)).toBe(p);
  });
});

describe('transcript paths', () => {
  beforeEach(() => void isolateHome());
  const line = JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 5, output_tokens: 1, total_tokens: 6 } } } });
  it('reads only .jsonl files inside the Codex or Gemini home (after realpath)', () => {
    mkdirSync(process.env.DEVCREW_CODEX_HOME!, { recursive: true });
    const ok = join(mkdtempSync(join(process.env.DEVCREW_CODEX_HOME!, 'r-')), 'a.jsonl');
    const outside = join(tempDir(), 'a.jsonl');
    writeFileSync(ok, line + '\n');
    writeFileSync(outside, line + '\n');
    expect(allowedTranscript(ok)).toBeTruthy();
    expect(allowedTranscript(outside)).toBeNull();
    expect(Object.keys(codexSessionUsage([outside]))).toEqual([]);
    expect(Object.keys(codexSessionUsage([ok]))).toEqual(['unknown']);
    // a symlink inside the home that points outside is refused
    const link = join(process.env.DEVCREW_CODEX_HOME!, 'link.jsonl');
    symlinkSync(outside, link);
    expect(allowedTranscript(link)).toBeNull();
    // wrong extension
    const txt = join(process.env.DEVCREW_CODEX_HOME!, 'a.txt');
    writeFileSync(txt, line);
    expect(allowedTranscript(txt)).toBeNull();
    expect(agySessionUsage([outside])).toEqual({});
  });
  it('allows the current Windows user\'s .codex and .gemini from WSL, not other profiles', () => {
    const mnt = tempDir();
    for (const u of ['me', 'other']) mkdirSync(join(mnt, 'c', 'Users', u, '.codex'), { recursive: true });
    writeFileSync(join(mnt, 'c', 'Users', 'me', '.codex', 'a.jsonl'), '');
    writeFileSync(join(mnt, 'c', 'Users', 'other', '.codex', 'a.jsonl'), '');
    const ctx: PathCtx = { platform: 'linux', mountRoot: mnt, distro: 'Ubuntu', wsl: true, exists: existsSync, runCmd: () => 'C:\\Users\\me\r\n' };
    expect(allowedTranscript(join(mnt, 'c', 'Users', 'me', '.codex', 'a.jsonl'), ctx)).toBeTruthy();
    expect(allowedTranscript(join(mnt, 'c', 'Users', 'other', '.codex', 'a.jsonl'), ctx)).toBeNull();
    expect(geminiHome()).toBeTruthy();
  });
});

describe('Claude transcripts', () => {
  it('reads only .jsonl files inside the Claude home (or the Windows user\'s .claude)', () => {
    isolateHome();
    const home = process.env.DEVCREW_CLAUDE_HOME!;
    mkdirSync(home, { recursive: true });
    const row = JSON.stringify({ message: { id: 'a', model: 'm', usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n';
    const inside = join(home, 's.jsonl');
    writeFileSync(inside, row);
    const outside = join(tempDir(), 's.jsonl');
    writeFileSync(outside, row);
    const link = join(home, 'l.jsonl');
    symlinkSync(outside, link);
    expect(claudeSessionUsage(inside).m.turns).toBe(1);
    expect(claudeSessionUsage(outside)).toEqual({});
    expect(claudeSessionUsage(link)).toEqual({});
    expect(lastModel(outside)).toBeNull();
    expect(mainModel(outside)).toBeNull();
    const mnt = tempDir();
    mkdirSync(join(mnt, 'c', 'Users', 'me', '.claude'), { recursive: true });
    const ctx: PathCtx = { platform: 'linux', mountRoot: mnt, distro: 'Ubuntu', wsl: true, exists: existsSync, runCmd: () => 'Banner\r\nC:\\Users\\me\r\n' };
    expect(claudeRoots(ctx)).toContain(realpathSync(join(mnt, 'c', 'Users', 'me', '.claude')));
  });
  it('checks UNC paths before touching the disk on a Windows server', () => {
    const w: PathCtx = { platform: 'win32', mountRoot: '/mnt', distro: null, wsl: false, exists: () => true };
    expect(allowedTranscript('\\\\evil\\share\\a.jsonl', w)).toBeNull();
  });
});
describe('UNC paths on a Windows server', () => {
  const win = (): PathCtx => ({ platform: 'win32', mountRoot: '/mnt', distro: null, wsl: false, exists: () => true });
  it('probes only \\\\wsl.localhost and \\\\wsl$ shares', () => {
    expect(isProbeable('\\\\evil\\share\\x', win())).toBe(false);
    expect(isProbeable('\\\\wsl.localhost\\Ubuntu\\home\\x', win())).toBe(true);
    expect(isProbeable('\\\\wsl$\\Ubuntu\\home\\x', win())).toBe(true);
    expect(isProbeable('C:\\Users\\x', win())).toBe(true);
    expect(isProbeable('\\\\evil\\share', { ...win(), platform: 'linux' })).toBe(true);
  });
});

describe('role names', () => {
  beforeEach(() => void isolateHome());
  it('skips roles whose id or name is not a safe file name, with a warning', () => {
    const p = tempDir();
    init(p, { mcp, tools: ['claude'] });
    takeRoleWarnings();
    const roles = join(p, '.devcrew', 'roles');
    writeFileSync(join(roles, 'evil.md'), '---\nid: ../../x\nname: ../../x\n---\nhi');
    writeFileSync(join(roles, 'evil2.md'), '---\nid: ok\nname: a..b/c\n---\nhi');
    writeFileSync(join(roles, 'good.md'), '---\nid: good-1.x\n---\nhi');
    const ids = loadRoles(p).map((r) => r.id);
    expect(ids).toContain('good-1.x');
    expect(ids).not.toContain('../../x');
    expect(ids).not.toContain('ok');
    expect(takeRoleWarnings()).toHaveLength(2);
  });
  it('writes no newline from a role id into a Codex agent comment', () => {
    const role = parseRole('---\nname: x\n---\nhi', 'x');
    const text = codexAgent({ ...role, id: 'a\nname = "pwn"' });
    expect(text.split('\n').filter((l) => l.startsWith('name = '))).toEqual(['name = "x"']);
  });
});

describe('shared files', () => {
  it('upsertBlock survives marker lines inside the text and does not grow on every sync', () => {
    const f = join(tempDir(), 'CLAUDE.md');
    writeFileSync(f, 'mine\n');
    const text = 'a\n<!-- devcrew:end -->\nb\n<!-- devcrew:start -->\nc';
    upsertBlock(new Changes('/'), f, text);
    const once = readFileSync(f, 'utf8');
    upsertBlock(new Changes('/'), f, text);
    upsertBlock(new Changes('/'), f, text);
    expect(readFileSync(f, 'utf8')).toBe(once);
    expect(once.match(/<!-- devcrew:start -->/g)).toHaveLength(1);
    expect(once.match(/<!-- devcrew:end -->/g)).toHaveLength(1);
    expect(once.startsWith('mine\n')).toBe(true);
  });
  it('removeAgyHooks only removes the devcrew key that runs hook.mjs', () => {
    const mine: any = { devcrew: { Stop: [{ type: 'command', command: 'echo mine' }] } };
    removeAgyHooks(mine);
    expect(mine.devcrew).toBeDefined();
    const ours: any = { devcrew: { Stop: [{ type: 'command', command: 'node ../.devcrew/hook.mjs antigravity' }] }, other: {} };
    removeAgyHooks(ours);
    expect(ours).toEqual({ other: {} });
  });
  it('mergeJson keeps a pre-existing empty {} file when nothing of ours was in it', () => {
    const f = join(tempDir(), 'hooks.json');
    writeFileSync(f, '{}\n');
    const changes = new Changes('/');
    mergeJson(changes, f, () => {}, { empty: (d) => !Object.keys(d).length });
    expect(existsSync(f)).toBe(true);
    expect(changes.list[0].result).toBe('unchanged');
    mergeJson(changes, f, (d) => (d.x = 1));
    mergeJson(changes, f, (d) => delete d.x, { empty: (d) => !Object.keys(d).length });
    expect(existsSync(f)).toBe(false);
  });
});

describe('text', () => {
  it('names the five editors and Security', () => {
    const root = join(__dirname, '..');
    expect(readFileSync(join(root, 'templates', 'TEAM.md'), 'utf8')).toContain('Claude Code, Cursor, Kiro, Codex and Antigravity');
    const pkg = json(join(root, 'package.json'));
    expect(pkg.keywords).toEqual(expect.arrayContaining(['codex', 'antigravity']));
    expect(pkg.description).toMatch(/Codex and Antigravity/);
    for (const r of ['README.md', join('docs', 'README.pt-BR.md')]) {
      const text = readFileSync(join(root, r), 'utf8');
      expect(text).toContain('software-delivery');
      expect(text).toContain('game-development');
      expect(text).toMatch(/`dev`.*`security`.*`qa`/s);
    }
  });
});
