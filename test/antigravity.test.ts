import { appendFileSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AGY_PROJECT_HOOK,
  antigravityAgent,
  antigravityHookEntry,
  antigravityTools,
  geminiHome,
  geminiMcpFile,
  geminiTargets,
  mergeAgyHooks,
} from '../src/adapters/antigravity.js';
import { getCard, readBoard } from '../src/board.js';
import { type PathCtx } from '../src/pathmap.js';
import { CLI_PATH } from '../src/paths.js';
import { codexMcpFor, wslBridgeLaunch } from '../src/files.js';
import { init, sync } from '../src/init.js';
import { createMcpServer, pickProject } from '../src/mcp.js';
import { loadRoles } from '../src/roles.js';
import { AutoBoard } from '../src/server/autoboard.js';
import { AgyState, normalize } from '../src/server/normalize.js';
import { Store } from '../src/server/store.js';
import { Limits, agyLastModel, agySessionUsage } from '../src/server/usage.js';
import { removeProject, removeUserLevel } from '../src/uninstall.js';
import { watchOff, watchOn } from '../src/watch.js';
import { isolateHome, tempDir } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const read = (p: string) => readFileSync(p, 'utf8');
const json = (p: string) => JSON.parse(read(p));
const fixture = (f: string) => read(join(__dirname, 'fixtures', 'real', f)).trim().split('\n');
const hookLines = () => fixture('agy-hooks.jsonl').map((l) => JSON.parse(l));
const ROOT = '58e27223-980e-40a4-b865-dad10deb1cb3';
const CHILD = '8a9bc45a-9d54-4e25-897a-da6527822d02';
/** The real run's Windows project folder (and the file in it) as a folder of this machine. */
const relocate = (d: any, project: string, type = 'dev') =>
  JSON.parse(
    JSON.stringify(d)
      .replace(/c:\\\\Users\\\\user\\\\proj\\\\agy(\\\\hello\.txt)?/gi, (_m, f) => project.replace(/\\/g, '\\\\') + (f ? '/hello.txt' : ''))
      .replace(/"TypeName":"helper"/, `"TypeName":"${type}"`),
  );
const n = (d: any, st = new AgyState()) => normalize({ tool: 'antigravity', data: d }, st);

describe('Antigravity events (real run)', () => {
  const run = (rename = 'dev') => {
    const st = new AgyState();
    return hookLines().map((d) => {
      if (d.toolCall?.args?.TypeName) d.toolCall.args.TypeName = rename;
      return n(d, st);
    });
  };
  it('turns every line of the real run into what it means', () => {
    const out = run();
    const kinds = out.map((e) => e.kind);
    expect(kinds).toEqual([
      'session.start', // root SessionStart
      'prompt', // root PreInvocation, first time
      'tool', // invoke_subagent
      'subagent.start', // child SessionStart
      'other', // root PostInvocation
      'other', // child PreInvocation
      'other', // root PreInvocation, same prompt
      'other', // root PostInvocation
      'other', // root Stop, fullyIdle false
      'file.edit', // child write_file
      'other', // child PostInvocation
      'other', // child PreInvocation
      'tool', // child send_message
      'other', // root PreInvocation
      'other', // child PostInvocation
      'other', // child PreInvocation
      'other', // child PostInvocation
      'subagent.stop', // child Stop, fullyIdle true
      'tool', // root read_file
      'other', // root PostInvocation
      'other', // root PreInvocation
      'other', // root PostInvocation
      'stop', // root Stop, fullyIdle true
    ]);
    // one session: the root conversation, whoever speaks
    expect(new Set(out.map((e) => e.session))).toEqual(new Set([ROOT]));
    expect(out[0]).toMatchObject({ source: 'antigravity', model: 'gemini-4-hydrogen-high', project: 'c:\\Users\\user\\proj\\agy' });
    expect(out[1]).toMatchObject({ title: 'Create a file hello.txt containing hi', role: null });
    expect(out[2]).toMatchObject({ tool: 'invoke_subagent', role: null });
    expect(out[2].title).toMatch(/^invoke_subagent → dev: Create the file/);
    expect(out[3]).toMatchObject({ role: 'dev', title: 'dev started' });
    expect(out[3].detail).toMatch(/containing `hi`/);
    expect(out[9]).toMatchObject({ kind: 'file.edit', role: 'dev', tool: 'write_file', file: 'c:\\Users\\user\\proj\\agy\\hello.txt' });
    expect(out[12]).toMatchObject({ role: 'dev', tool: 'send_message' });
    expect(out[17]).toMatchObject({ role: 'dev', title: 'dev finished', detail: 'Created `c:\\Users\\user\\proj\\agy\\hello.txt` containing `hi`. DONE' });
    expect(out[18]).toMatchObject({ role: null, tool: 'read_file', kind: 'tool' });
  });
  it('the role is the TypeName of invoke_subagent, hyphens included', () => {
    const out = run('tech-lead');
    expect(out[3].role).toBe('tech-lead');
    expect(out[9].role).toBe('tech-lead');
    expect(out[17].role).toBe('tech-lead');
  });
  it('a verdict comes from the child\'s last send_message', () => {
    const st = new AgyState();
    const base = { rootConversationId: 'R', workspacePaths: ['/p'], modelName: 'm' };
    n({ ...base, conversationId: 'R', hookEventName: 'PostToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: 'qa', Prompt: 'check' } }, result: 'ok\n"conversationId": "K1"\n' }, st);
    n({ ...base, conversationId: 'K1', hookEventName: 'SessionStart' }, st);
    n({ ...base, conversationId: 'K1', hookEventName: 'PostToolUse', toolCall: { name: 'send_message', args: { Recipient: 'R', Message: 'first' } } }, st);
    n({ ...base, conversationId: 'K1', hookEventName: 'PostToolUse', toolCall: { name: 'send_message', args: { Recipient: 'R', Message: `${'x'.repeat(5000)}\nAll good.\nVERDICT: pass` } } }, st);
    const stop = n({ ...base, conversationId: 'K1', hookEventName: 'Stop', fullyIdle: true }, st);
    expect(stop).toMatchObject({ kind: 'subagent.stop', role: 'qa', verdict: 'pass' });
    expect(stop.detail!.length).toBeLessThanOrEqual(2000);
    expect(stop.detail).toMatch(/VERDICT: pass$/);
  });
  it('several subagents in one call, in the array form and the single form', () => {
    const st = new AgyState();
    const base = { rootConversationId: 'R', workspacePaths: ['/p'] };
    const result = '"conversationId":  "A1" ... "conversationId":  "B2"';
    const call = n({ ...base, conversationId: 'R', hookEventName: 'PostToolUse', toolCall: { name: 'invoke_subagent', args: { Subagents: [{ TypeName: 'dev', Prompt: 'a' }, { TypeName: 'qa', Prompt: 'b' }] } }, result }, st);
    expect(call.title).toMatch(/^invoke_subagent → dev, qa/);
    expect(n({ ...base, conversationId: 'B2', hookEventName: 'SessionStart' }, st)).toMatchObject({ kind: 'subagent.start', role: 'qa' });
    expect(n({ ...base, conversationId: 'A1', hookEventName: 'SessionStart' }, st)).toMatchObject({ kind: 'subagent.start', role: 'dev' });
    const st2 = new AgyState();
    n({ ...base, conversationId: 'R', hookEventName: 'PostToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: 'po' } }, result }, st2);
    expect([n({ ...base, conversationId: 'A1', hookEventName: 'SessionStart' }, st2).role, n({ ...base, conversationId: 'B2', hookEventName: 'SessionStart' }, st2).role]).toEqual(['po', 'po']);
  });
  it('a subagent whose id was never seen takes the roles still waiting', () => {
    const st = new AgyState();
    const base = { rootConversationId: 'R', workspacePaths: ['/p'] };
    n({ ...base, conversationId: 'R', hookEventName: 'PostToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: 'dev' } }, result: 'no ids here' }, st);
    expect(n({ ...base, conversationId: 'Z', hookEventName: 'SessionStart' }, st).role).toBe('dev');
  });
  it('detects a new prompt by its text, and again after the root went idle', () => {
    const st = new AgyState();
    const pre = (text: string) => n({ conversationId: 'R', rootConversationId: 'R', workspacePaths: ['/p'], hookEventName: 'PreInvocation', lastUserInput: text }, st).kind;
    expect(pre('a')).toBe('prompt');
    expect(pre('a')).toBe('other');
    expect(pre('b')).toBe('prompt');
    expect(n({ conversationId: 'R', rootConversationId: 'R', hookEventName: 'Stop', fullyIdle: false }, st).kind).toBe('other');
    expect(pre('b')).toBe('other');
    expect(n({ conversationId: 'R', rootConversationId: 'R', hookEventName: 'Stop', fullyIdle: true }, st).kind).toBe('stop');
    expect(pre('b')).toBe('prompt');
    expect(pre('')).toBe('other');
  });
  it('reports tool errors, commands and file edits', () => {
    const p = (name: string, args: any, error = '') => n({ conversationId: 'R', rootConversationId: 'R', workspacePaths: ['/p'], hookEventName: 'PostToolUse', toolCall: { name, args }, error });
    expect(p('run_command', { CommandLine: 'npm test' })).toMatchObject({ kind: 'tool', title: 'npm test' });
    expect(p('run_command', { CommandLine: 'npm test' }, 'exit 1')).toMatchObject({ kind: 'tool.error', ok: false, detail: 'exit 1' });
    expect(p('edit_file', { TargetFile: '/p/a.ts' })).toMatchObject({ kind: 'file.edit', file: '/p/a.ts' });
    expect(p('replace_file_content', { TargetFile: '/p/a.ts' })).toMatchObject({ kind: 'file.edit' });
    expect(p('read_file', { Path: '/p/a.ts' })).toMatchObject({ kind: 'tool', file: '/p/a.ts', title: 'read_file /p/a.ts' });
    expect(p('write_file', {})).toMatchObject({ kind: 'tool' });
  });
  it('never throws on odd payloads', () => {
    for (const d of [{}, { hookEventName: 7 }, { hookEventName: 'PostToolUse' }, { hookEventName: 'PostToolUse', toolCall: 'x', error: {} }, { hookEventName: 'PostToolUse', toolCall: { name: 5, args: null }, result: 5 }, { hookEventName: 'Stop', conversationId: 4, rootConversationId: [] }, { hookEventName: 'SessionStart', conversationId: 'c', rootConversationId: 'r', workspacePaths: [3] }, { hookEventName: 'PostToolUse', conversationId: 'c', rootConversationId: 'r', toolCall: { name: 'invoke_subagent', args: { Subagents: [null, 5] } }, result: 7 }])
      expect(() => n(d)).not.toThrow();
    expect(() => normalize({ tool: 'antigravity' })).not.toThrow();
  });
});

describe('Antigravity on the board', () => {
  let project: string;
  let store: Store;
  beforeEach(() => {
    const home = isolateHome();
    project = tempDir();
    init(project, { mcp, tools: ['antigravity'] });
    store = new Store(home);
    const auto = new AutoBoard();
    store.on('event', (e) => e.session && auto.handle(e, store.sessions.get(`${e.source}:${e.session}`)));
  });
  const replay = (type = 'dev') => hookLines().map((d) => store.ingest({ tool: 'antigravity', data: relocate(d, project, type) }));
  it('replays the real run: card created and moved, edit attributed, turn closed', () => {
    const out = replay();
    expect(out.filter((e) => !e)).toHaveLength(14);
    const got = out.filter(Boolean) as any[];
    expect(got.map((e) => e.kind)).toEqual(['session.start', 'prompt', 'tool', 'subagent.start', 'file.edit', 'tool', 'subagent.stop', 'tool', 'stop']);
    expect(got.find((e) => e.kind === 'file.edit')).toMatchObject({ role: 'dev', file: 'hello.txt' });
    // the main agent's own tool events are the Coordinator's, even while a subagent runs
    expect(got.filter((e) => e.tool === 'invoke_subagent' || e.tool === 'read_file').every((e) => e.role === 'coordinator')).toBe(true);
    const cards = readBoard(project).cards;
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ id: 'C-001', assignee: 'dev', title: 'Create a file hello.txt containing hi' });
    // dev started: doing; dev finished: review; the root's idle Stop closes it, as for the other editors
    expect(cards[0].history.map((h: any) => h.to)).toEqual(['doing', 'review', 'done']);
    const s = store.sessions.get(`antigravity:${ROOT}`)!;
    expect(s).toMatchObject({ busy: false, active: [], source: 'antigravity', prompts: 1, edits: 1 });
    expect(s.model).toBe('gemini-4-hydrogen-high');
  });
  it('keys the subagent instance by its own conversation id', () => {
    const out = replay().filter(Boolean) as any[];
    expect(out.find((e) => e.kind === 'subagent.start')?.agent).toBe(CHILD);
    expect(out.find((e) => e.kind === 'file.edit')?.agent).toBe(CHILD);
    expect(out.find((e) => e.kind === 'subagent.stop')?.agent).toBe(CHILD);
    expect(out.filter((e) => e.tool === 'invoke_subagent').every((e) => !e.agent)).toBe(true);
    const s = store.sessions.get(`antigravity:${ROOT}`)!;
    expect(s.agents).toEqual([]);
    expect(store.turns).toHaveLength(1);
    expect(store.turns[0]).toMatchObject({ roles: ['dev'], counts: { edits: 1 } });
  });
  it('tracks the running instance until it stops', () => {
    const lines = hookLines();
    const stop = lines.findIndex((d) => d.hookEventName === 'Stop' && d.conversationId === CHILD && d.fullyIdle === true);
    for (const d of lines.slice(0, stop)) store.ingest({ tool: 'antigravity', data: relocate(d, project) });
    const s = store.sessions.get(`antigravity:${ROOT}`)!;
    expect(s.agents).toMatchObject([{ id: CHILD, role: 'dev' }]);
    expect(s.agents[0].last).toBeTruthy();
  });
  it('the Stop that is not fully idle changes nothing', () => {
    const out = replay();
    // up to the root's first Stop (fullyIdle false): the card is in doing and the session is busy
    const first = hookLines().findIndex((d) => d.hookEventName === 'Stop');
    expect(out[first]).toBeNull();
    const fresh = tempDir();
    init(fresh, { mcp, tools: ['antigravity'] });
    const st = new Store(tempDir());
    const auto = new AutoBoard();
    st.on('event', (e) => e.session && auto.handle(e, st.sessions.get(`${e.source}:${e.session}`)));
    for (const d of hookLines().slice(0, first + 1)) st.ingest({ tool: 'antigravity', data: relocate(d, fresh) });
    expect(readBoard(fresh).cards[0].status).toBe('doing');
    expect(st.sessions.get(`antigravity:${ROOT}`)).toMatchObject({ busy: true, active: ['dev'] });
  });
  it('a role that is not in the team does not break anything', () => {
    const out = replay('helper');
    expect(out.filter(Boolean).length).toBeGreaterThan(5);
    expect(readBoard(project).cards.every((c) => c.assignee !== 'helper')).toBe(true);
    expect(store.sessions.get(`antigravity:${ROOT}`)!.active).toEqual([]);
  });
  it('QA after dev, each as its own subagent conversation, closes the card', () => {
    const d = (data: any) => store.ingest({ tool: 'antigravity', data: { rootConversationId: 'R', workspacePaths: [project], cwd: project, modelName: 'm', ...data } });
    d({ conversationId: 'R', hookEventName: 'PreInvocation', lastUserInput: 'Add a pause menu' });
    for (const [id, role, reply] of [['K1', 'dev', 'Done'], ['K2', 'qa', 'ok\nVERDICT: pass']] as const) {
      d({ conversationId: 'R', hookEventName: 'PostToolUse', toolCall: { name: 'invoke_subagent', args: { TypeName: role, Prompt: 'go' } }, result: `"conversationId": "${id}"` });
      d({ conversationId: id, hookEventName: 'SessionStart' });
      d({ conversationId: id, hookEventName: 'PostToolUse', toolCall: { name: 'send_message', args: { Recipient: 'R', Message: reply } } });
      d({ conversationId: id, hookEventName: 'Stop', fullyIdle: true });
      if (role === 'dev') expect(getCard(project, 'C-001').status).toBe('review');
      else expect(getCard(project, 'C-001').status).toBe('done');
    }
    expect(getCard(project, 'C-001').history.map((h: any) => h.to)).toEqual(['doing', 'review', 'qa', 'done']);
  });
  it('a second prompt with the same text after the idle Stop starts a new turn', () => {
    replay();
    const s = () => store.sessions.get(`antigravity:${ROOT}`)!;
    expect(s().prompts).toBe(1);
    store.ingest({ tool: 'antigravity', data: { conversationId: ROOT, rootConversationId: ROOT, workspacePaths: [project], hookEventName: 'PreInvocation', lastUserInput: 'Create a file hello.txt containing hi' } });
    expect(s()).toMatchObject({ prompts: 2, busy: true });
  });
});

describe('Antigravity transcripts', () => {
  let dir: string;
  beforeEach(() => {
    isolateHome();
    mkdirSync(geminiHome(), { recursive: true });
    dir = mkdtempSync(join(geminiHome(), 'agy-'));
  });
  it('reads tokens per model from the real transcript', () => {
    const file = join(dir, 'transcript_full.jsonl');
    writeFileSync(file, fixture('agy-transcript.jsonl').join('\n') + '\n');
    expect(agySessionUsage([file])).toEqual({ 'gemini-4-hydrogen-high': { input: 17177, output: 367, cacheRead: 12594, cacheWrite: 0, turns: 2 } });
    expect(agyLastModel(file)).toBe('gemini-4-hydrogen-high');
  });
  it('finds the sibling file name, counts a folder once, sums conversations, survives garbage and is incremental', () => {
    const a = join(dir, 'a');
    const b = join(dir, 'b');
    mkdirSync(a);
    mkdirSync(b);
    const step = (i: number, model: string, input: number, out: number) => JSON.stringify({ step_index: i, type: 'PLANNER_RESPONSE', model, input_tokens: input, cache_read_tokens: 0, output_tokens: out });
    // only transcript.jsonl exists but the hook named transcript_full.jsonl
    writeFileSync(join(a, 'transcript.jsonl'), [step(1, 'm1', 100, 10), 'garbage {', JSON.stringify({ step_index: 2, type: 'USER_INPUT' }), step(3, 'm2', 50, 5)].join('\n') + '\n');
    writeFileSync(join(b, 'transcript_full.jsonl'), step(1, 'm1', 7, 1) + '\n');
    writeFileSync(join(b, 'transcript.jsonl'), step(1, 'm1', 7, 1) + '\n');
    const paths = [join(a, 'transcript_full.jsonl'), join(b, 'transcript_full.jsonl'), join(b, 'transcript.jsonl'), join(dir, 'missing', 'transcript.jsonl')];
    expect(agySessionUsage(paths)).toEqual({ m1: { input: 107, output: 11, cacheRead: 0, cacheWrite: 0, turns: 2 }, m2: { input: 50, output: 5, cacheRead: 0, cacheWrite: 0, turns: 1 } });
    // a half-written line waits; a rewritten step does not count twice
    appendFileSync(join(a, 'transcript.jsonl'), step(4, 'm1', 20, 2).slice(0, 30));
    expect(agySessionUsage([paths[0]]).m1.turns).toBe(1);
    appendFileSync(join(a, 'transcript.jsonl'), step(4, 'm1', 20, 2).slice(30) + '\n' + step(4, 'm1', 25, 3) + '\n');
    expect(agySessionUsage([paths[0]]).m1).toEqual({ input: 125, output: 13, cacheRead: 0, cacheWrite: 0, turns: 2 });
  });
  it('the store counts the root and the subagent transcripts, and the dashboard has no limits for it', () => {
    const project = tempDir();
    init(project, { mcp, tools: ['antigravity'] });
    const root = join(dir, 'root');
    const child = join(dir, 'child');
    mkdirSync(root);
    mkdirSync(child);
    writeFileSync(join(root, 'transcript_full.jsonl'), fixture('agy-transcript.jsonl').join('\n') + '\n');
    writeFileSync(join(child, 'transcript_full.jsonl'), fixture('agy-transcript.jsonl').join('\n') + '\n');
    const store = new Store(process.env.DEVCREW_HOME!);
    const d = (data: any) => store.ingest({ tool: 'antigravity', data: { rootConversationId: 'R', workspacePaths: [project], modelName: 'gemini-4-hydrogen-high', ...data } });
    d({ conversationId: 'R', hookEventName: 'SessionStart', transcriptPath: join(root, 'transcript_full.jsonl') });
    d({ conversationId: 'K', hookEventName: 'Stop', fullyIdle: true, transcriptPath: join(child, 'transcript_full.jsonl') });
    const usage = store.recentEvents().filter((e) => e.kind === 'usage').at(-1)!;
    expect(usage.models!['gemini-4-hydrogen-high']).toMatchObject({ input: 34354, output: 734, cacheRead: 25188, turns: 4 });
    expect(usage.current).toBe('gemini-4-hydrogen-high');
    expect(store.sessions.get('antigravity:R')!.models['gemini-4-hydrogen-high'].turns).toBe(4);
    const lim = new Limits().get().antigravity;
    expect(lim.meters).toEqual([]);
    expect(lim.note).toMatch(/does not share plan limits/);
  });
});

describe('Antigravity files', () => {
  let project: string;
  let home: string;
  beforeEach(() => {
    home = isolateHome();
    project = tempDir();
  });
  const gem = () => geminiHome();
  const agy = (t: string[] = ['antigravity']) => init(project, { mcp, tools: t as any });
  it('hooks.json: flat events flat, grouped events grouped, never PreToolUse', () => {
    agy();
    const h = json(join(project, '.agents', 'hooks.json'));
    expect(Object.keys(h)).toEqual(['devcrew']);
    const flat = (cmd = AGY_PROJECT_HOOK) => [{ type: 'command', command: cmd, timeout: 5 }];
    expect(h.devcrew).toEqual({
      SessionStart: flat(),
      PreInvocation: flat(),
      PostInvocation: flat(),
      PostToolUse: [{ matcher: '*', hooks: flat() }],
      Stop: flat(),
    });
    expect(AGY_PROJECT_HOOK).toBe('node ../.devcrew/hook.mjs antigravity');
    expect(JSON.stringify(h)).not.toContain('PreToolUse');
    for (const e of ['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop']) for (const x of h.devcrew[e]) expect(x).not.toHaveProperty('hooks');
  });
  it('writes subagents with the marker, tools and no model', () => {
    agy();
    const roles = loadRoles(project).filter((r) => !r.main);
    const dev = read(join(project, '.agents', 'agents', 'dev.md'));
    expect(dev.startsWith('---\nname: dev\n')).toBe(true);
    expect(dev).toContain('subagent: true\nmainAgent: false\ntools: ["read_file", "edit_file", "write_file", "run_command", "manage_task", "search_web"]\n---\n<!-- generated by devcrew: edit .devcrew/roles/dev.md');
    expect(dev).not.toMatch(/^model:/m);
    expect(readdirSync(join(project, '.agents', 'agents')).sort()).toEqual(roles.map((r) => `${r.name}.md`).sort());
    const qa = antigravityAgent(roles.find((r) => r.id === 'qa')!);
    expect(qa).toContain('tools: ["read_file", "run_command", "manage_task", "search_web"]');
    const po = antigravityTools({ ...roles[0], kiroTools: ['read', 'write', 'shell', 'web', '@devcrew'], readonly: true });
    expect(po).toEqual(['read_file', 'run_command', 'manage_task', 'search_web']);
  });
  it('shares AGENTS.md with Codex: one block', () => {
    init(project, { mcp, tools: ['codex', 'antigravity'] });
    const text = read(join(project, 'AGENTS.md'));
    expect(text.split('<!-- devcrew:start -->')).toHaveLength(2);
    expect(existsSync(join(project, '.agents', 'rules'))).toBe(false);
    agy();
    expect(read(join(project, 'AGENTS.md'))).toBe(text);
  });
  it('writes the global MCP entry and is idempotent', () => {
    const c1 = agy();
    const file = geminiMcpFile(gem());
    expect(json(file)).toEqual({ mcpServers: { devcrew: { command: 'devcrew', args: ['mcp'], env: {} } } });
    expect(c1.list.find((c) => c.file.endsWith('mcp_config.json'))?.result).toBe('created');
    const before = snap(project) + read(file);
    const c2 = sync(project, { mcp, tools: ['antigravity'] });
    expect(snap(project) + read(file)).toBe(before);
    expect(c2.list.filter((c) => c.result === 'updated' || c.result === 'created')).toEqual([]);
  });
  it('keeps what is yours through init and uninstall', () => {
    const own = (f: string, t: string) => {
      mkdirSync(join(f, '..'), { recursive: true });
      writeFileSync(f, t);
    };
    own(join(project, '.agents', 'agents', 'mine.md'), '---\nname: mine\n---\nhi\n');
    own(join(project, '.agents', 'rules', 'style.md'), 'be nice\n');
    own(join(project, '.agents', 'hooks.json'), JSON.stringify({ mine: { Stop: [{ type: 'command', command: 'echo hi', timeout: 3 }] } }));
    own(join(project, 'AGENTS.md'), '# My rules\n\nUse tabs.\n');
    own(geminiMcpFile(gem()), JSON.stringify({ mcpServers: { other: { command: 'x', args: [] } }, theme: 'dark' }));
    own(join(gem(), 'config', 'hooks.json'), JSON.stringify({ mine: { Stop: [{ type: 'command', command: 'echo u', timeout: 3 }] } }));
    agy();
    expect(Object.keys(json(join(project, '.agents', 'hooks.json'))).sort()).toEqual(['devcrew', 'mine']);
    expect(Object.keys(json(geminiMcpFile(gem())).mcpServers).sort()).toEqual(['devcrew', 'other']);
    watchOn();
    expect(Object.keys(json(join(gem(), 'config', 'hooks.json'))).sort()).toEqual(['devcrew', 'mine']);
    const user = json(join(gem(), 'config', 'hooks.json')).devcrew;
    expect(user.Stop[0].command).toBe(`node "${join(home, 'hook.mjs')}" antigravity --global`);
    expect(user.PostToolUse[0].hooks[0].command).toBe(user.Stop[0].command);
    expect(JSON.stringify(user)).not.toContain('PreToolUse');
    removeProject(project);
    removeUserLevel();
    expect(read(join(project, '.agents', 'agents', 'mine.md'))).toBe('---\nname: mine\n---\nhi\n');
    expect(readdirSync(join(project, '.agents', 'agents'))).toEqual(['mine.md']);
    expect(read(join(project, '.agents', 'rules', 'style.md'))).toBe('be nice\n');
    expect(json(join(project, '.agents', 'hooks.json'))).toEqual({ mine: { Stop: [{ type: 'command', command: 'echo hi', timeout: 3 }] } });
    expect(read(join(project, 'AGENTS.md'))).toBe('# My rules\n\nUse tabs.\n');
    expect(json(geminiMcpFile(gem()))).toEqual({ mcpServers: { other: { command: 'x', args: [] } }, theme: 'dark' });
    expect(json(join(gem(), 'config', 'hooks.json'))).toEqual({ mine: { Stop: [{ type: 'command', command: 'echo u', timeout: 3 }] } });
  });
  it('uninstall leaves nothing of ours: files, folders, global entry (a file we created goes)', () => {
    agy();
    watchOn();
    expect(existsSync(join(gem(), 'config', 'hooks.json'))).toBe(true);
    removeProject(project);
    expect(readdirSync(project)).toEqual([]);
    removeUserLevel();
    expect(existsSync(geminiMcpFile(gem()))).toBe(false);
    expect(existsSync(join(gem(), 'config', 'hooks.json'))).toBe(false);
    // idempotent
    expect(() => removeProject(project)).not.toThrow();
    expect(() => removeUserLevel()).not.toThrow();
  });
  it('a global MCP file that was empty stays empty; one with other content stays valid', () => {
    mkdirSync(join(gem(), 'config'), { recursive: true });
    writeFileSync(geminiMcpFile(gem()), '');
    agy();
    expect(json(geminiMcpFile(gem())).mcpServers.devcrew.command).toBe('devcrew');
    removeProject(project);
    removeUserLevel();
    expect(existsSync(geminiMcpFile(gem()))).toBe(true);
    expect(read(geminiMcpFile(gem()))).toBe('');
  });
  it('an invalid global MCP file is skipped, not overwritten', () => {
    mkdirSync(join(gem(), 'config'), { recursive: true });
    writeFileSync(geminiMcpFile(gem()), '{ nope');
    const c = agy();
    expect(c.list.find((x) => x.file.endsWith('mcp_config.json'))?.result).toBe('skipped');
    expect(read(geminiMcpFile(gem()))).toBe('{ nope');
    removeProject(project);
    removeUserLevel();
    expect(read(geminiMcpFile(gem()))).toBe('{ nope');
  });
  it('watch --off removes only its hook', () => {
    watchOn();
    expect(json(join(gem(), 'config', 'hooks.json')).devcrew).toBeTruthy();
    watchOff();
    expect(existsSync(join(gem(), 'config', 'hooks.json'))).toBe(false);
  });
  it('mergeAgyHooks replaces only its own key', () => {
    const cfg: any = { devcrew: { old: [] }, theirs: { Stop: [] } };
    mergeAgyHooks(cfg, 'x');
    expect(cfg.theirs).toEqual({ Stop: [] });
    expect(cfg.devcrew).toEqual(antigravityHookEntry('x'));
  });
  it('init without antigravity writes none of it', () => {
    agy(['claude']);
    expect(existsSync(join(project, '.agents'))).toBe(false);
    expect(existsSync(geminiMcpFile(gem()))).toBe(false);
  });
});

/** Every file of a folder with its content, for comparing before and after. */
function snap(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else out.push(`${join(d, e.name)}\n${readFileSync(join(d, e.name), 'utf8')}`);
    }
  };
  walk(dir);
  return out.sort().join('\n--\n');
}

describe('Antigravity global targets (WSL)', () => {
  const ctx = (mnt: string, over: Partial<PathCtx> = {}): PathCtx => ({ platform: 'linux', mountRoot: mnt, distro: 'Ubuntu', wsl: true, exists: existsSync, runCmd: () => 'C:\\Users\\me\r\n', ...over });
  it('adds only the CURRENT Windows user\'s .gemini folder, started through wsl.exe', () => {
    const mnt = tempDir('mnt-');
    for (const u of ['me', 'other', 'Public', 'Default', 'nogemini', 'All Users']) mkdirSync(join(mnt, 'c', 'Users', u, u === 'nogemini' ? '.other' : '.gemini'), { recursive: true });
    const targets = geminiTargets(mcp, ctx(mnt), {}, '/home/u');
    expect(targets).toEqual([
      { home: '/home/u/.gemini', launch: mcp, windows: false },
      { home: join(mnt, 'c', 'Users', 'me', '.gemini'), launch: { command: 'wsl.exe', args: ['-d', 'Ubuntu', '-e', process.execPath, CLI_PATH, 'mcp'] }, windows: true },
    ]);
  });
  it('the bridge omits -d when the distro is unknown', () => {
    expect(wslBridgeLaunch(ctx('/mnt', { distro: null }), '/n/node', '/c/cli.js')).toEqual({ command: 'wsl.exe', args: ['-e', '/n/node', '/c/cli.js', 'mcp'] });
  });
  it('codexMcpFor: bridge only for a project on a drive mount in WSL', () => {
    const normal = { command: 'devcrew', args: ['mcp'] };
    const bridge = wslBridgeLaunch(ctx('/mnt'));
    expect(codexMcpFor('/mnt/c/proj', normal, ctx('/mnt'))).toEqual(bridge);
    expect(codexMcpFor('/home/u/proj', normal, ctx('/mnt'))).toEqual(normal);
    expect(codexMcpFor('/mnt/wsl/x', normal, ctx('/mnt'))).toEqual(normal);
    expect(codexMcpFor('/mnt/c/proj', normal, ctx('/mnt', { wsl: false }))).toEqual(normal);
    expect(codexMcpFor('C:\\proj', normal, ctx('/mnt', { wsl: false, platform: 'win32' }))).toEqual(normal);
  });
  it('syncCodex writes the bridge for a /mnt project, escaped and idempotent, replacing the old form', async () => {
    const { syncCodex } = await import('../src/adapters/codex.js');
    const { Changes } = await import('../src/files.js');
    const mnt = tempDir('mnt-');
    const proj = join(mnt, 'c', 'proj');
    mkdirSync(join(proj, '.codex'), { recursive: true });
    const cfg = join(proj, '.codex', 'config.toml');
    writeFileSync(cfg, '# devcrew:start\n[mcp_servers.devcrew]\ncommand = "wsl.exe"\nargs = ["-e", "bash", "-lc", "devcrew mcp"]\n# devcrew:end\n');
    const run = () => syncCodex(proj, [], '', mcp, new Changes(proj), false, ctx(mnt));
    run();
    const text = readFileSync(cfg, 'utf8');
    expect(text).not.toContain('bash');
    expect(text).toContain(`"-d", "Ubuntu", "-e", ${JSON.stringify(process.execPath)}, ${JSON.stringify(CLI_PATH)}, "mcp"`);
    run();
    expect(readFileSync(cfg, 'utf8')).toBe(text);
  });
  it('outside WSL, or with DEVCREW_GEMINI_HOME, only one home', () => {
    const mnt = tempDir('mnt-');
    mkdirSync(join(mnt, 'c', 'Users', 'me', '.gemini'), { recursive: true });
    expect(geminiTargets(mcp, ctx(mnt, { wsl: false }), {}, '/home/u')).toHaveLength(1);
    expect(geminiTargets(mcp, ctx(mnt, { platform: 'win32', wsl: false }), {}, 'C:\\Users\\me')).toHaveLength(1);
    expect(geminiTargets(mcp, ctx(mnt), { DEVCREW_GEMINI_HOME: '/x/g' }, '/home/u')).toEqual([{ home: '/x/g', launch: mcp, windows: false }]);
  });
  it('sync writes the wsl.exe entry in the Windows profile and uninstall cleans the same set', async () => {
    const { syncGeminiMcp, removeGeminiMcp } = await import('../src/adapters/antigravity.js');
    const { Changes } = await import('../src/files.js');
    isolateHome();
    const mnt = tempDir('mnt-');
    const win = join(mnt, 'c', 'Users', 'me', '.gemini');
    mkdirSync(win, { recursive: true });
    mkdirSync(join(win, 'config'), { recursive: true });
    writeFileSync(geminiMcpFile(win), JSON.stringify({ mcpServers: { keep: { command: 'k', args: [] } } }));
    const host = tempDir('host-');
    const targets = geminiTargets(mcp, ctx(mnt), {}, host);
    const changes = new Changes(host);
    syncGeminiMcp(changes, targets);
    expect(json(geminiMcpFile(win)).mcpServers.devcrew).toEqual({ command: 'wsl.exe', args: ['-d', 'Ubuntu', '-e', process.execPath, CLI_PATH, 'mcp'], env: {} });
    expect(json(geminiMcpFile(join(host, '.gemini'))).mcpServers.devcrew.command).toBe('devcrew');
    expect(changes.list.find((c) => c.file.includes('Users'))?.note).toMatch(/wsl\.exe/);
    removeGeminiMcp(new Changes(host), targets);
    expect(json(geminiMcpFile(win))).toEqual({ mcpServers: { keep: { command: 'k', args: [] } } });
    expect(existsSync(geminiMcpFile(join(host, '.gemini')))).toBe(false);
  });
});

describe('MCP project argument', () => {
  let a: string;
  let b: string;
  beforeEach(() => {
    isolateHome();
    a = tempDir();
    b = tempDir();
    init(a, { mcp, tools: ['claude'] });
    init(b, { mcp, tools: ['claude'] });
  });
  it('is used only when the server is not in a devcrew project', () => {
    const outside = tempDir();
    expect(pickProject(outside, b)).toBe(b);
    expect(pickProject(outside, join(b, 'src', 'deep'))).toBe(b);
    expect(pickProject(a, b)).toBe(a);
    expect(pickProject(a)).toBe(a);
    expect(pickProject(outside, '')).toBe(outside);
    expect(pickProject(outside, '  ')).toBe(outside);
  });
  it('every board tool accepts it', async () => {
    const outside = tempDir();
    const server: any = createMcpServer(outside);
    const tools = server._registeredTools as Record<string, any>;
    expect(Object.keys(tools).sort()).toEqual(['board_comment', 'board_create', 'board_get', 'board_list', 'board_update', 'team_roles']);
    for (const t of Object.values(tools)) {
      const shape = t.inputSchema?.shape ?? t.inputSchema;
      expect(Object.keys(shape)).toContain('project');
      expect(shape.project.description).toMatch(/workspace path/i);
      expect(shape.project.isOptional()).toBe(true);
    }
    const call = async (name: string, args: any) => (await tools[name].handler(args, {})).content[0].text;
    const created = JSON.parse(await call('board_create', { title: 'From Antigravity', project: b }));
    expect(created.title).toBe('From Antigravity');
    expect(readBoard(b).cards).toHaveLength(1);
    expect(readBoard(a).cards).toHaveLength(0);
    expect(JSON.parse(await call('board_list', { project: b })).cards).toHaveLength(1);
    expect(JSON.parse(await call('board_get', { id: created.id, project: b })).title).toBe('From Antigravity');
    expect(await call('board_comment', { id: created.id, text: 'hi', project: b })).toMatch(/Comment added/);
    expect(JSON.parse(await call('board_update', { id: created.id, status: 'todo', project: b })).status).toBe('todo');
    expect(JSON.parse(await call('team_roles', { project: b })).map((r: any) => r.id)).toContain('dev');
  });
  it('is unchanged without it', async () => {
    const server: any = createMcpServer(a);
    const tools = server._registeredTools;
    const text = (await tools.board_create.handler({ title: 'Plain' }, {})).content[0].text;
    expect(JSON.parse(text).title).toBe('Plain');
    expect(readBoard(a).cards).toHaveLength(1);
  });
});
