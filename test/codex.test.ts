import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { agentsMdBlock, syncAgentsMd } from '../src/adapters/agentsmd.js';
import { codexAgent, codexHome, tomlMultiline, tomlString } from '../src/adapters/codex.js';
import { getCard, readBoard } from '../src/board.js';
import { Changes } from '../src/files.js';
import { init, sync } from '../src/init.js';
import { loadRoles } from '../src/roles.js';
import { AutoBoard } from '../src/server/autoboard.js';
import { normalize, patchFiles, verdict } from '../src/server/normalize.js';
import { Store } from '../src/server/store.js';
import { Limits, codexSessionUsage, takeCodexLimitsChanged } from '../src/server/usage.js';
import { removeProject, removeUserLevel } from '../src/uninstall.js';
import { watchOff, watchOn } from '../src/watch.js';
import { isolateHome, tempDir } from './helpers.js';
const mcp = { command: 'devcrew', args: ['mcp'] };
const read = (p: string) => readFileSync(p, 'utf8');
const fixture = (f: string) => read(join(__dirname, 'fixtures', 'real', f)).trim().split('\n');
const hookLines = () => fixture('codex-hooks.jsonl').map((l) => JSON.parse(l));
/** Every file (relative path → content) and folder under `dir`. */
function snapshot(dir: string) {
  const files: Record<string, string> = {};
  const folders: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      const abs = join(d, n);
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(abs).isDirectory()) {
        folders.push(r);
        walk(abs, r);
      } else files[r] = read(abs);
    }
  };
  walk(dir, '');
  return { files, folders: folders.sort() };
}
// ---------- a minimal TOML string reader (just enough to round-trip what devcrew writes) ----------
const ESC: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
function readString(src: string, at: number): { value: string; end: number } {
  const multi = src.startsWith('"""', at);
  let i = at + (multi ? 3 : 1);
  if (multi && src[i] === '\n') i++; // the first newline is trimmed
  let out = '';
  for (;;) {
    if (i >= src.length) throw new Error('unterminated string');
    const c = src[i];
    if (multi ? src.startsWith('"""', i) : c === '"') return { value: out, end: i + (multi ? 3 : 1) };
    if (c === '\\') {
      const n = src[i + 1];
      if (n === 'u') {
        out += String.fromCodePoint(parseInt(src.slice(i + 2, i + 6), 16));
        i += 6;
      } else if (ESC[n] !== undefined) {
        out += ESC[n];
        i += 2;
      } else throw new Error(`bad escape \\${n}`);
      continue;
    }
    if (!multi && c === '\n') throw new Error('newline in a basic string');
    if (c !== '\n' && c !== '\t' && (c < ' ' || c === '\x7f')) throw new Error('raw control character');
    out += c;
    i++;
  }
}
function parseToml(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < src.length) {
    if (src[i] === '\n') i++;
    else if (src[i] === '#') i = src.indexOf('\n', i) === -1 ? src.length : src.indexOf('\n', i) + 1;
    else {
      const m = /^([A-Za-z_][\w-]*) = /.exec(src.slice(i))!;
      const { value, end } = readString(src, i + m[0].length);
      out[m[1]] = value;
      i = end;
    }
  }
  return out;
}
const role = (over: Record<string, unknown> = {}) => ({ id: 'x', name: 'x', title: 'X', short: 'X', color: '#000', description: 'd', readonly: false, main: false, kiroTools: [], prompt: 'p', ...over }) as any;
describe('TOML strings', () => {
  const nasty = [
    'plain',
    'He said "hi" and ""two"" and """three""" and """"four"""" and five """""',
    'C:\\new\\table\\ \\u0041 \\" \\\\',
    "it's ''' triple '''' single quotes",
    'tab\there, bell \x07, nul-ish \x01, del \x7f, form \f, backspace \b',
    'line one\r\nline two\rline three',
    'emoji 😀 and ünïcödé and lone \ud800 surrogate',
    'ends with a quote"',
    'ends with two quotes""',
    '"""',
    'starts\n\n\nwith blank lines inside\n',
  ];
  for (const text of nasty) {
    it(`round-trips ${JSON.stringify(text).slice(0, 50)}`, () => {
      const expected = text.replace(/\r\n/g, '\n').replace(/[\ud800-\udbff](?![\udc00-\udfff])/g, '\ufffd');
      const file = codexAgent(role({ name: text, description: text, prompt: text }));
      const parsed = parseToml(file);
      // developer_instructions: line endings are normalized to \n and trailing newlines dropped
      expect(parsed.developer_instructions).toBe(expected.replace(/\r/g, '\r').replace(/\n+$/, '') + '\n');
      const wellFormed = text.replace(/[\ud800-\udbff](?![\udc00-\udfff])/g, '\ufffd');
      expect(parsed.description).toBe(wellFormed);
      expect(parsed.name).toBe(wellFormed);
    });
  }
  it('escapes a single-line string completely', () => {
    expect(tomlString('a"b\\c\nd\u0001\u007f')).toBe('"a\\"b\\\\c\\nd\\u0001\\u007f"');
  });
  it('escapes only the third quote of a run, and keeps the text readable', () => {
    expect(tomlMultiline('say "hi" ok')).toBe('"""\nsay "hi" ok\n"""');
    expect(tomlMultiline('a"""b')).toBe('"""\na""\\"b\n"""');
  });
  it('is the file Codex needs: marker comment first, three keys, no model key', () => {
    const file = codexAgent(role({ id: 'dev', name: 'dev', description: 'Does things', prompt: 'Hello\n\nWorld' }));
    expect(file.split('\n')[0]).toBe('# generated by devcrew: edit .devcrew/roles/dev.md and run `devcrew sync`');
    expect(Object.keys(parseToml(file))).toEqual(['name', 'description', 'developer_instructions']);
    expect(file).not.toMatch(/^model/m);
  });
  it('tells read-only roles not to modify files', () => {
    const ro = parseToml(codexAgent(role({ readonly: true, prompt: 'Review.' }))).developer_instructions;
    expect(ro).toMatch(/^Review\.\n\nYou are a read-only role: do not create, edit, delete or move any file/);
    expect(parseToml(codexAgent(role({ prompt: 'Review.' }))).developer_instructions).toBe('Review.\n');
  });
});
describe('Codex events (real fixture)', () => {
  const byEvent = (name: string) => hookLines().filter((d) => d.hook_event_name === name);
  const n = (d: any, env: any = {}) => normalize({ tool: 'codex', data: d, ...env });
  it('normalizes every line of the real run', () => {
    const kinds = hookLines().map((d) => {
      const e = n(d);
      expect(e.source).toBe('codex');
      expect(e.session).toBe('01a25aab-14e7-7422-aeea-15dade66b8f8');
      expect(e.project).toBe('C:\\Users\\user\\proj\\codex');
      expect(e.model).toBe('gpt-6-luna');
      return `${d.hook_event_name}:${e.kind}`;
    });
    expect(kinds).toEqual([
      'SessionStart:session.start',
      'UserPromptSubmit:prompt',
      'PreToolUse:other',
      'PostToolUse:tool',
      'SubagentStart:subagent.start',
      'PreToolUse:other',
      'PreToolUse:other',
      'PostToolUse:tool',
      'PreToolUse:other',
      'PostToolUse:tool',
      'PreToolUse:other',
      'PostToolUse:tool',
      'SubagentStop:subagent.stop',
      'PostToolUse:tool',
      'Stop:stop',
    ]);
  });
  it('reads the subagent from agent_type, for its start, stop and every tool it runs', () => {
    expect(n(byEvent('SubagentStart')[0])).toMatchObject({ kind: 'subagent.start', role: 'helper', title: 'helper started' });
    expect(n(byEvent('SubagentStop')[0])).toMatchObject({ kind: 'subagent.stop', role: 'helper', detail: 'DONE' });
    const inside = byEvent('PostToolUse').filter((d) => d.tool_name === 'Bash');
    expect(inside).toHaveLength(3);
    for (const d of inside) expect(n(d)).toMatchObject({ kind: 'tool', role: 'helper', tool: 'Bash', ok: true });
    expect(n(inside[2]).title).toBe("Get-Content -Raw -LiteralPath 'C:\\Users\\user\\proj\\codex\\hello.txt'");
  });
  it('treats the delegation tools as ordinary tool events of the main agent', () => {
    const [spawn, wait] = byEvent('PostToolUse').filter((d) => /^collaboration/.test(d.tool_name));
    expect(n(spawn)).toMatchObject({ kind: 'tool', role: null, tool: 'collaborationspawn_agent', title: 'collaborationspawn_agent → helper: create_hello' });
    expect(n(wait)).toMatchObject({ kind: 'tool', role: null, title: 'collaborationwait_agent' });
  });
  it('gives the prompt and the end of the turn', () => {
    expect(n(byEvent('UserPromptSubmit')[0])).toMatchObject({ kind: 'prompt', detail: expect.stringContaining('Use the helper agent') });
    expect(n(byEvent('Stop')[0])).toMatchObject({ kind: 'stop', detail: 'done' });
    expect(n(byEvent('SessionStart')[0]).title).toBe('Session started (startup)');
  });
  it('reads the verdict from the full reply, not the clipped detail', () => {
    const long = `${'finding '.repeat(600)}\nVERDICT: fail`;
    const e = n({ hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'a', agent_type: 'qa', last_assistant_message: long });
    expect(e.verdict).toBe('fail');
    expect(e.detail!.length).toBeLessThan(long.length);
    expect(verdict(e.detail)).toBe('fail');
  });
  it('edits: apply_patch (files from the patch text), Edit and Write', () => {
    const patch = '*** Begin Patch\n*** Add File: src/a.ts\n+x\n*** Update File: src/b.ts\n@@\n-a\n+b\n*** Delete File: old.txt\n*** End Patch';
    expect(patchFiles(patch)).toEqual(['src/a.ts', 'src/b.ts', 'old.txt']);
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: patch } })).toMatchObject({ kind: 'file.edit', file: 'src/a.ts', title: 'apply_patch src/a.ts, src/b.ts, old.txt', tool: 'apply_patch' });
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: patch })).toMatchObject({ kind: 'file.edit', file: 'src/a.ts' });
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: 'garbage' } })).toMatchObject({ kind: 'file.edit', title: 'apply_patch' });
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/p/a.ts' } })).toMatchObject({ kind: 'file.edit', file: '/p/a.ts' });
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { path: '/p/b.ts' } })).toMatchObject({ kind: 'file.edit', file: '/p/b.ts' });
  });
  it('MCP tools are tools; a permission request is waiting', () => {
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'mcp__devcrew__board_get', tool_input: { id: 'C-001' } })).toMatchObject({ kind: 'tool', tool: 'mcp__devcrew__board_get', refs: ['C-001'] });
    expect(n({ hook_event_name: 'PostToolUse', tool_name: 'mcp__devcrew__board_get', tool_input: { id: 'C-001' } }, {}).title).toBe('mcp__devcrew__board_get C-001');
    expect(n({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf x', description: 'Delete the build folder' } })).toMatchObject({ kind: 'waiting', title: 'Waiting for approval: Delete the build folder' });
    expect(n({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' } }).title).toBe('Waiting for approval: npm test');
    expect(normalize({ tool: 'codex', data: { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'echo C-007' } } }).refs).toEqual(['C-007']);
  });
  it('never throws on odd payloads', () => {
    for (const d of [{}, { hook_event_name: 'Weird', agent_type: 5 }, { hook_event_name: 'PostToolUse' }, { hook_event_name: 'PostToolUse', tool_name: 7, tool_input: 'x' }, { hook_event_name: 'PermissionRequest', tool_input: null }, { hook_event_name: 'SubagentStop', agent_type: {}, last_assistant_message: 5 }])
      expect(() => n(d)).not.toThrow();
    expect(() => normalize({ tool: 'codex' })).not.toThrow();
  });
});
describe('Codex on the board', () => {
  let project: string;
  let store: Store;
  let events: any[];
  beforeEach(() => {
    const home = isolateHome();
    project = tempDir();
    init(project, { mcp, tools: ['codex'] });
    store = new Store(home);
    const auto = new AutoBoard();
    store.on('event', (e) => e.session && auto.handle(e, store.sessions.get(`${e.source}:${e.session}`)));
    events = [];
  });
  const replay = (rename = true, filter?: (d: any) => boolean) =>
    hookLines()
      .filter((d) => !filter || filter(d))
      .map((d) => {
        const text = JSON.stringify(d).replaceAll('C:\\\\Users\\\\user\\\\proj\\\\codex', project.replace(/\\/g, '\\\\')).replace(/"agent_type":"helper"/g, rename ? '"agent_type":"dev"' : '"agent_type":"helper"');
        return store.ingest({ tool: 'codex', data: JSON.parse(text) });
      });
  it('replays the real run: card created, moved, tool events attributed, turn closed', () => {
    const out = replay();
    // PreToolUse is dropped (devcrew registers none)
    expect(out.filter((e) => !e)).toHaveLength(5);
    const got = out.filter(Boolean) as any[];
    const bySub = got.filter((e) => e.kind === 'tool' && e.tool === 'Bash');
    expect(bySub).toHaveLength(3);
    expect(bySub.every((e) => e.role === 'dev')).toBe(true);
    const main = got.filter((e) => e.tool?.startsWith('collaboration'));
    expect(main.every((e) => e.role === 'coordinator')).toBe(true);
    const board = readBoard(project).cards;
    expect(board).toHaveLength(1);
    expect(board[0]).toMatchObject({ id: 'C-001', assignee: 'dev' });
    expect(board[0].title).toMatch(/helper agent to create a file hello\.txt/);
    // dev's reply moves it to review; the end of the turn closes a card nobody sent to QA, as for the other editors
    expect(board[0].history.map((h: any) => h.to)).toEqual(['doing', 'review', 'done']);
    expect(getCard(project, 'C-001').status).toBe('done');
    const s = store.sessions.get('codex:01a25aab-14e7-7422-aeea-15dade66b8f8')!;
    expect(s).toMatchObject({ busy: false, active: [], tools: 5, source: 'codex' });
    expect(s.model).toBe('gpt-6-luna');
  });
  it('keys the subagent instance by agent_id, with its last tool and the turn summary', () => {
    const SUB = '01a25aab-2c88-7802-9edd-d533c68e425c';
    const key = 'codex:01a25aab-14e7-7422-aeea-15dade66b8f8';
    const out = replay(true, (d) => d.hook_event_name !== 'SubagentStop' && d.hook_event_name !== 'Stop').filter(Boolean) as any[];
    expect(out.find((e) => e.kind === 'subagent.start')?.agent).toBe(SUB);
    expect(out.filter((e) => e.tool === 'Bash').every((e) => e.agent === SUB)).toBe(true);
    // The main agent's tools (no agent_id) are not the subagent's.
    expect(out.filter((e) => e.tool?.startsWith('collaboration')).every((e) => !e.agent)).toBe(true);
    const agents = store.sessions.get(key)!.agents;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ id: SUB, role: 'dev' });
    expect(agents[0].last).toBeTruthy();
    replay(true, (d) => d.hook_event_name === 'SubagentStop' || d.hook_event_name === 'Stop');
    expect(store.sessions.get(key)!.agents).toEqual([]);
    expect(store.turns.at(-1)).toMatchObject({ key, roles: ['dev'], runs: { dev: 1 } });
  });
  it('QA after dev through Codex subagents closes the card', () => {
    const d = (data: any) => store.ingest({ tool: 'codex', data: { session_id: 'S', cwd: project, model: 'm', ...data } });
    d({ hook_event_name: 'UserPromptSubmit', prompt: 'Add a pause menu' });
    d({ hook_event_name: 'SubagentStart', agent_id: 'd', agent_type: 'dev' });
    d({ hook_event_name: 'SubagentStop', agent_id: 'd', agent_type: 'dev', last_assistant_message: 'Done' });
    expect(getCard(project, 'C-001').status).toBe('review');
    d({ hook_event_name: 'SubagentStart', agent_id: 'q', agent_type: 'qa' });
    expect(getCard(project, 'C-001').status).toBe('qa');
    d({ hook_event_name: 'SubagentStop', agent_id: 'q', agent_type: 'qa', last_assistant_message: 'ok\nVERDICT: pass' });
    expect(getCard(project, 'C-001').status).toBe('done');
  });
  it('an agent that is not in the team does not break anything', () => {
    const out = replay(false);
    const sub = out.filter(Boolean).filter((e: any) => e.role === 'helper');
    expect(sub.length).toBeGreaterThan(3);
    expect(readBoard(project).cards.every((c) => c.assignee !== 'helper')).toBe(true);
    expect(store.sessions.get('codex:01a25aab-14e7-7422-aeea-15dade66b8f8')!.active).toEqual([]);
  });
  it('a project hook and the user-level hook reporting the same event count once', () => {
    const data = { session_id: 'D', cwd: project, hook_event_name: 'UserPromptSubmit', turn_id: 't1', prompt: 'hello' };
    expect(store.ingest({ tool: 'codex', data })).toBeTruthy();
    expect(store.ingest({ tool: 'codex', data: { ...data } })).toBeNull();
    expect(store.ingest({ tool: 'codex', data: { ...data, turn_id: 't2' } })).toBeTruthy();
  });
});
describe('Codex rollout files', () => {
  let dir: string;
  beforeEach(() => {
    isolateHome();
    mkdirSync(codexHome(), { recursive: true });
    dir = mkdtempSync(join(codexHome(), 'rollout-'));
  });
  it('reads the totals and the plan limit from the real rollout', () => {
    const file = join(dir, 'main.jsonl');
    writeFileSync(file, fixture('codex-rollout.jsonl').join('\n') + '\n');
    takeCodexLimitsChanged();
    const t = codexSessionUsage([file]);
    // input_tokens includes the cached ones: 46873 - 15360 uncached; output 104; 3 token_count lines = 3 turns
    expect(t).toEqual({ 'gpt-6-luna': { input: 31513, output: 104, cacheRead: 15360, cacheWrite: 0, turns: 3 } });
    expect(takeCodexLimitsChanged()).toBe(true);
    expect(takeCodexLimitsChanged()).toBe(false);
    const limits = new Limits().get().codex;
    expect(limits.source).toBe('rollout');
    expect(limits.meters).toEqual([{ label: '30 days', percent: 0, resetsAt: new Date(1799409378 * 1000).toISOString() }]);
    expect(limits.updatedAt).toBe(Date.parse('2026-12-09T11:58:42.543Z'));
  });
  it('is incremental, sums subagent files, survives garbage and splits by model', () => {
    const tc = (total: number, input: number, out: number, extra: any = {}) =>
      JSON.stringify({ timestamp: '2027-01-01T00:00:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: out, total_tokens: total } }, ...extra } });
    const ctx = (model: string) => JSON.stringify({ type: 'turn_context', payload: { model } });
    const main = join(dir, 'a.jsonl');
    const sub = join(dir, 'b.jsonl');
    writeFileSync(main, [ctx('m1'), tc(110, 100, 10), 'not json {"token_count"', '"turn_context" garbage'].join('\n') + '\n');
    writeFileSync(sub, [ctx('m1'), tc(55, 50, 5)].join('\n') + '\n');
    expect(codexSessionUsage([main, sub, join(dir, 'missing.jsonl')])).toEqual({ m1: { input: 150, output: 15, cacheRead: 0, cacheWrite: 0, turns: 2 } });
    // a half-written line is kept for later; a model switch counts the difference for the new model
    appendFileSync(main, ctx('m2') + '\n' + tc(310, 280, 30).slice(0, 40));
    expect(codexSessionUsage([main])).toEqual({ m1: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, turns: 1 } });
    appendFileSync(main, tc(310, 280, 30).slice(40) + '\n');
    expect(codexSessionUsage([main, sub])).toEqual({ m1: { input: 150, output: 15, cacheRead: 0, cacheWrite: 0, turns: 2 }, m2: { input: 180, output: 20, cacheRead: 0, cacheWrite: 0, turns: 1 } });
  });
  it('labels the windows and keeps the latest rate limit', () => {
    const rl = (at: string, p: any, s: any = null) =>
      JSON.stringify({ timestamp: at, type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: { primary: p, secondary: s } } });
    const f = join(dir, 'r.jsonl');
    writeFileSync(f, [rl('2030-01-02T00:00:00Z', { used_percent: 40, window_minutes: 300, resets_at: 1893456000 }, { used_percent: 7.5, window_minutes: 10080, resets_at: 1893459000 }), rl('2030-01-01T00:00:00Z', { used_percent: 99, window_minutes: 300 })].join('\n') + '\n');
    codexSessionUsage([f]);
    expect(new Limits().get().codex.meters.map((m) => [m.label, m.percent])).toEqual([['5-hour window', 40], ['Week', 7.5]]);
  });
  it('the store counts it at the end of a turn, from Windows paths too', () => {
    const home = process.env.DEVCREW_HOME!;
    const project = tempDir();
    init(project, { mcp, tools: ['codex'] });
    const main = join(dir, 'main.jsonl');
    const sub = join(dir, 'sub.jsonl');
    writeFileSync(main, fixture('codex-rollout.jsonl').join('\n') + '\n');
    writeFileSync(sub, fixture('codex-rollout.jsonl').join('\n') + '\n');
    const store = new Store(home);
    const d = (data: any) => store.ingest({ tool: 'codex', data: { session_id: 'U', cwd: project, model: 'gpt-6-luna', transcript_path: main, ...data } });
    d({ hook_event_name: 'SessionStart' });
    d({ hook_event_name: 'SubagentStop', agent_id: 'a', agent_type: 'dev', agent_transcript_path: sub, last_assistant_message: 'x' });
    const usage = store.recentEvents().filter((e) => e.kind === 'usage').at(-1)!;
    expect(usage.models!['gpt-6-luna']).toMatchObject({ input: 63026, output: 208, cacheRead: 30720, turns: 6 });
    expect(usage.current).toBe('gpt-6-luna');
    expect(store.sessions.get('codex:U')!.models['gpt-6-luna'].output).toBe(208);
  });
});
describe('Codex init, sync and uninstall', () => {
  let project: string;
  beforeEach(() => {
    isolateHome();
    project = tempDir();
  });
  const j = (p: string) => JSON.parse(read(join(project, p)));
  it('creates the Codex files and a second sync changes nothing', () => {
    init(project, { mcp, tools: ['codex'] });
    for (const f of ['po', 'tech-lead', 'dev', 'security', 'qa']) {
      const parsed = parseToml(read(join(project, '.codex', 'agents', `${f}.toml`)));
      expect(parsed.name).toBe(f);
      expect(parsed.developer_instructions.startsWith(loadRoles(project).find((r) => r.name === f)!.prompt + '\n')).toBe(true);
    }
    expect(existsSync(join(project, '.codex', 'agents', 'coordinator.toml'))).toBe(false);
    const hooks = j('.codex/hooks.json').hooks;
    expect(Object.keys(hooks)).toEqual(['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop', 'PermissionRequest']);
    expect(hooks.PostToolUse[0].matcher).toBe('*');
    expect(hooks.PostToolUse[0].hooks[0]).toEqual({ type: 'command', command: 'node .devcrew/hook.mjs codex', async: true, timeout: 5 });
    expect(hooks.Stop[0].hooks[0].async).toBeUndefined();
    expect(hooks.PermissionRequest[0].hooks[0].async).toBeUndefined();
    expect(hooks.PreToolUse).toBeUndefined();
    expect(read(join(project, '.codex', 'config.toml'))).toBe('# devcrew:start\n# generated by devcrew: edit .devcrew/ and run `devcrew sync`\n[mcp_servers.devcrew]\ncommand = "devcrew"\nargs = ["mcp"]\n# devcrew:end\n');
    expect(read(join(project, 'AGENTS.md'))).toBe(`<!-- devcrew:start -->\n${agentsMdBlock(read(join(project, '.devcrew', 'TEAM.md')))}\n<!-- devcrew:end -->\n`);
    const before = snapshot(project);
    const again = sync(project, { mcp, tools: ['codex'] });
    expect(again.list.filter((c) => c.result !== 'unchanged')).toEqual([]);
    expect(snapshot(project)).toEqual(before);
    // The other editors are not touched when only codex is chosen
    expect(existsSync(join(project, '.claude'))).toBe(false);
  });
  it('sync without --tools includes Codex; with other tools it does not', () => {
    init(project, { mcp, tools: ['kiro'] });
    expect(existsSync(join(project, '.codex'))).toBe(false);
    expect(existsSync(join(project, 'AGENTS.md'))).toBe(false);
    sync(project, { mcp });
    expect(existsSync(join(project, '.codex', 'hooks.json'))).toBe(true);
  });
  it('the AGENTS.md helper writes once per sync and warns about a big block', () => {
    init(project, { mcp, tools: ['codex'] });
    const changes = new Changes(project);
    syncAgentsMd(changes, project, 'team');
    syncAgentsMd(changes, project, 'team');
    expect(changes.list.filter((c) => c.file === 'AGENTS.md')).toHaveLength(1);
    const big = new Changes(project);
    syncAgentsMd(big, project, 'x'.repeat(21 * 1024));
    expect(big.list.find((c) => c.file === 'AGENTS.md')!.note).toMatch(/32 KiB/);
  });
  it('keeps what the user has and gives it back byte for byte', () => {
    const own = {
      'AGENTS.md': '# My rules\n\nBe kind.\n',
      '.codex/config.toml': 'model = "x"\n\n[agents]\nmax_threads = 2\n\n[mcp_servers.other]\ncommand = "o"\n',
      '.codex/agents/mine.toml': 'name = "mine"\ndescription = "d"\ndeveloper_instructions = "x"\n',
    };
    for (const [f, text] of Object.entries(own)) {
      mkdirSync(join(project, f, '..'), { recursive: true });
      writeFileSync(join(project, f), text);
    }
    const userHooks = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }], PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'lint' }] }] } };
    writeFileSync(join(project, '.codex', 'hooks.json'), JSON.stringify(userHooks, null, 2) + '\n');
    init(project, { mcp, tools: ['codex'] });
    expect(read(join(project, '.codex', 'config.toml')).startsWith(own['.codex/config.toml'] + '\n# devcrew:start')).toBe(true);
    expect(read(join(project, 'AGENTS.md')).startsWith(own['AGENTS.md'] + '\n<!-- devcrew:start -->')).toBe(true);
    expect(j('.codex/hooks.json').hooks.Stop).toHaveLength(2);
    expect(j('.codex/hooks.json').hooks.Stop[0]).toEqual(userHooks.hooks.Stop[0]);
    // sync again, then uninstall
    sync(project, { mcp, tools: ['codex'] });
    expect(j('.codex/hooks.json').hooks.PostToolUse).toHaveLength(2);
    removeProject(project);
    for (const [f, text] of Object.entries(own)) expect(read(join(project, f))).toBe(text);
    expect(j('.codex/hooks.json')).toEqual(userHooks);
    expect(readdirSync(join(project, '.codex', 'agents'))).toEqual(['mine.toml']);
    expect(existsSync(join(project, '.devcrew'))).toBe(false);
  });
  it('uninstall removes what devcrew made and the folders it leaves empty', () => {
    init(project, { mcp, tools: ['codex'] });
    removeProject(project);
    expect(readdirSync(project)).toEqual([]);
  });
  it('a user agent file with the same name is not overwritten without --force', () => {
    mkdirSync(join(project, '.codex', 'agents'), { recursive: true });
    writeFileSync(join(project, '.codex', 'agents', 'dev.toml'), 'name = "dev"\n');
    const c = init(project, { mcp, tools: ['codex'] });
    expect(read(join(project, '.codex', 'agents', 'dev.toml'))).toBe('name = "dev"\n');
    expect(c.list.find((x) => x.file.endsWith('dev.toml'))!.result).toBe('skipped');
    removeProject(project);
    expect(read(join(project, '.codex', 'agents', 'dev.toml'))).toBe('name = "dev"\n');
  });
  it('refuses a config.toml with broken markers, and one that already defines the devcrew server', () => {
    mkdirSync(join(project, '.codex'), { recursive: true });
    const broken = 'a = 1\n# devcrew:start\nb = 2\n';
    writeFileSync(join(project, '.codex', 'config.toml'), broken);
    let c = init(project, { mcp, tools: ['codex'] });
    expect(c.list.find((x) => x.file.endsWith('config.toml'))).toMatchObject({ result: 'skipped', note: expect.stringContaining('malformed') });
    expect(read(join(project, '.codex', 'config.toml'))).toBe(broken);
    c = removeProject(project);
    expect(read(join(project, '.codex', 'config.toml'))).toBe(broken);
    expect(c.list.find((x) => x.file.endsWith('config.toml'))!.result).toBe('skipped');
    const own = '[mcp_servers.devcrew]\ncommand = "mine"\n';
    writeFileSync(join(project, '.codex', 'config.toml'), own);
    init(project, { mcp, tools: ['codex'] });
    expect(read(join(project, '.codex', 'config.toml'))).toBe(own);
    // reversed markers are malformed too
    writeFileSync(join(project, '.codex', 'config.toml'), '# devcrew:end\n# devcrew:start\n');
    init(project, { mcp, tools: ['codex'] });
    expect(read(join(project, '.codex', 'config.toml'))).toBe('# devcrew:end\n# devcrew:start\n');
  });
  it('an unreadable hooks.json is left alone', () => {
    mkdirSync(join(project, '.codex'), { recursive: true });
    writeFileSync(join(project, '.codex', 'hooks.json'), '{ nope');
    const c = init(project, { mcp, tools: ['codex'] });
    expect(c.list.find((x) => x.file.endsWith('hooks.json'))!.result).toBe('skipped');
    expect(read(join(project, '.codex', 'hooks.json'))).toBe('{ nope');
  });
  it('keeps CRLF config files CRLF', () => {
    mkdirSync(join(project, '.codex'), { recursive: true });
    const crlf = 'model = "x"\r\n';
    writeFileSync(join(project, '.codex', 'config.toml'), crlf);
    init(project, { mcp, tools: ['codex'] });
    const after = read(join(project, '.codex', 'config.toml'));
    expect(after.replace(/\r\n/g, '')).not.toContain('\n');
    removeProject(project);
    expect(read(join(project, '.codex', 'config.toml'))).toBe(crlf);
  });
  it('the other editors keep generating what they did', () => {
    init(project, { mcp, tools: ['claude', 'cursor', 'kiro'] });
    expect(existsSync(join(project, '.codex'))).toBe(false);
    expect(loadRoles(project).length).toBeGreaterThan(0);
  });
});
describe('watch with Codex', () => {
  beforeEach(() => {
    isolateHome();
    // outside DEVCREW_HOME, which uninstall deletes
    process.env.DEVCREW_CODEX_HOME = join(tempDir('codex-home-'), '.codex');
  });
  it('installs and removes the user-level hook, keeping the user’s own', () => {
    const file = join(codexHome(), 'hooks.json');
    expect(codexHome()).toBe(process.env.DEVCREW_CODEX_HOME);
    mkdirSync(codexHome(), { recursive: true });
    const mine = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
    writeFileSync(file, JSON.stringify(mine));
    watchOn();
    const on = JSON.parse(read(file)).hooks;
    expect(on.Stop).toHaveLength(2);
    expect(on.SessionStart[0].hooks[0].command).toMatch(/hook\.mjs" codex --global$/);
    watchOn();
    expect(JSON.parse(read(file)).hooks.Stop).toHaveLength(2);
    watchOff();
    expect(JSON.parse(read(file))).toEqual(mine);
    watchOn();
    removeUserLevel();
    expect(JSON.parse(read(file))).toEqual(mine);
  });
  it('removes a hooks.json that only had devcrew’s hooks, and uses CODEX_HOME when no override is set', () => {
    const file = join(codexHome(), 'hooks.json');
    watchOn();
    expect(existsSync(file)).toBe(true);
    watchOff();
    expect(existsSync(file)).toBe(false);
    const keep = process.env.DEVCREW_CODEX_HOME;
    delete process.env.DEVCREW_CODEX_HOME;
    process.env.CODEX_HOME = '/somewhere/codex';
    expect(codexHome()).toBe('/somewhere/codex');
    delete process.env.CODEX_HOME;
    process.env.DEVCREW_CODEX_HOME = keep;
  });
});
