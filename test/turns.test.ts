import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { Store, type Turn } from '../src/server/store.js';
import { isolateHome, tempDir } from './helpers.js';

let home: string;
let project: string;
let store: Store;
beforeEach(() => {
  home = isolateHome();
  project = tempDir();
  init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
  store = new Store(home);
});
const t = (input: number, output = 0) => ({ input, output, cacheRead: 0, cacheWrite: 0, turns: 1 });
const claude = (data: Record<string, unknown>, session = 's1') => store.ingest({ tool: 'claude', projectDir: project, data: { session_id: session, cwd: project, ...data } });
const usage = (input: number, output = 0, session = 's1') =>
  store.add({ id: `u${input}-${output}`, at: Date.now(), source: 'claude', kind: 'usage', project, session, role: null, title: 'Usage', models: { opus: t(input, output) } });
const agents = (key = 'claude:s1') => store.sessions.get(key)!.agents;

describe('subagent instances', () => {
  it('Claude: two parallel devs are two instances, each with its own last action', () => {
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Build two things' });
    claude({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'dev' });
    claude({ hook_event_name: 'SubagentStart', agent_id: 'a2', agent_type: 'dev' });
    const e1 = claude({ hook_event_name: 'PostToolUse', agent_id: 'a1', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: 'one.js' } });
    claude({ hook_event_name: 'PostToolUse', agent_id: 'a2', agent_type: 'dev', tool_name: 'Bash', tool_input: { command: 'npm test' } });
    expect(e1?.agent).toBe('a1');
    expect(agents().map((a) => [a.id, a.role, a.last])).toEqual([
      ['a1', 'dev', 'Edit one.js'],
      ['a2', 'dev', 'npm test'],
    ]);
    expect(store.sessions.get('claude:s1')!.active).toEqual(['dev', 'dev']);
    const stop = claude({ hook_event_name: 'SubagentStop', agent_id: 'a2', agent_type: 'dev', last_assistant_message: 'ok' });
    expect(stop?.agent).toBe('a2');
    expect(agents().map((a) => a.id)).toEqual(['a1']);
    claude({ hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'dev' });
    expect(agents()).toEqual([]);
  });

  it('Cursor and Kiro without ids: made-up ids paired in order, the only one running gets the tool events', () => {
    const cursor = (data: Record<string, unknown>) => store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', workspace_roots: [project], ...data } });
    cursor({ hook_event_name: 'beforeSubmitPrompt', prompt: 'Go' });
    const a = cursor({ hook_event_name: 'subagentStart', subagent_type: 'qa', subagent_model: 'gpt-5' });
    expect(a?.agent).toBe('qa#1');
    cursor({ hook_event_name: 'postToolUse', tool_name: 'Read', tool_input: { file_path: 'x.ts' } });
    expect(agents('cursor:c1')).toMatchObject([{ id: 'qa#1', role: 'qa', model: 'gpt-5', last: 'Read x.ts' }]);
    cursor({ hook_event_name: 'subagentStart', subagent_type: 'qa' });
    cursor({ hook_event_name: 'postToolUse', tool_name: 'Read', tool_input: { file_path: 'y.ts' } });
    // Two running and no ids: which one did it is unknown.
    expect(agents('cursor:c1').map((x) => x.last)).toEqual(['Read x.ts', undefined]);
    const stop = cursor({ hook_event_name: 'subagentStop', subagent_type: 'qa', summary: 'ok' });
    expect(stop?.agent).toBe('qa#1');
    expect(agents('cursor:c1').map((x) => x.id)).toEqual(['qa#2']);

    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k1', cwd: project, ...data } });
    kiro({ hook_event_name: 'UserPromptSubmit', prompt: 'Go' });
    kiro({ hook_event_name: 'PreToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } });
    kiro({ hook_event_name: 'PreToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } });
    kiro({ hook_event_name: 'PostToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' }, tool_response: 'done' });
    expect(agents('kiro:k1').map((x) => x.id)).toEqual(['dev#2']);
    // With a tool call id, start and stop pair by it.
    kiro({ hook_event_name: 'PreToolUse', tool_use_id: 'tu9', tool_name: 'invoke_sub_agent', tool_input: { name: 'qa' } });
    kiro({ hook_event_name: 'PostToolUse', tool_use_id: 'tu9', tool_name: 'invoke_sub_agent', tool_input: { name: 'qa' }, tool_response: 'ok' });
    expect(agents('kiro:k1').map((x) => x.id)).toEqual(['dev#2']);
  });

  it('replays a 0.10 log (no agent, no card) and a new one without phantom instances', () => {
    const at = Date.now();
    const line = (o: Record<string, unknown>) => JSON.stringify({ id: `x${Math.random()}`, at, source: 'claude', project, session: 'old', role: null, title: '', ...o });
    writeFileSync(
      join(home, 'events.jsonl'),
      [line({ kind: 'prompt', title: 'hi' }), line({ kind: 'subagent.start', role: 'dev' }), line({ kind: 'subagent.start', role: 'dev' }), line({ kind: 'subagent.stop', role: 'dev' })].join('\n') + '\n',
    );
    const s = new Store(home);
    s.load();
    expect(s.sessions.get('claude:old')!.agents.map((a) => a.id)).toEqual(['dev#2']);
    // Live events are logged with their instance and replay to the same state.
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Work' });
    claude({ hook_event_name: 'SubagentStart', agent_type: 'dev', agent_id: 'z1' });
    claude({ hook_event_name: 'SubagentStart', agent_type: 'qa', agent_id: 'z2' });
    claude({ hook_event_name: 'SubagentStop', agent_type: 'qa', agent_id: 'z2' });
    const again = new Store(home);
    again.load();
    expect(again.sessions.get('claude:s1')!.agents.map((a) => a.id)).toEqual(['z1']);
    // Long idle sessions drop what was running.
    const idle = new Store(home);
    writeFileSync(join(home, 'events.jsonl'), line({ kind: 'subagent.start', role: 'dev', at: at - 2 * 3600_000 }) + '\n');
    idle.load();
    expect(idle.sessions.get('claude:old')!.agents).toEqual([]);
  });
});

describe('finished turns', () => {
  const run = () => {
    usage(100, 10);
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Fix the jump' });
    claude({ hook_event_name: 'SubagentStart', agent_id: 'd1', agent_type: 'dev' });
    claude({ hook_event_name: 'PostToolUse', agent_id: 'd1', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: 'a.js' } });
    claude({ hook_event_name: 'PostToolUse', agent_id: 'd1', agent_type: 'dev', tool_name: 'Bash', tool_input: { command: 'npm test' } });
    claude({ hook_event_name: 'PostToolUseFailure', agent_id: 'd1', agent_type: 'dev', tool_name: 'Bash', tool_input: { command: 'npm run lint' }, error: 'boom' });
    claude({ hook_event_name: 'SubagentStop', agent_id: 'd1', agent_type: 'dev', last_assistant_message: 'done' });
    claude({ hook_event_name: 'SubagentStart', agent_id: 'q1', agent_type: 'qa' });
    claude({ hook_event_name: 'SubagentStop', agent_id: 'q1', agent_type: 'qa', last_assistant_message: 'ok\nVERDICT: pass' });
    usage(400, 50);
    claude({ hook_event_name: 'Stop' });
  };

  it('sums up a turn: roles, counts, tokens, milestones, and emits it', () => {
    const seen: Turn[] = [];
    store.on('turn', (x) => seen.push(x));
    run();
    expect(store.turns).toHaveLength(1);
    const turn = store.turns[0];
    expect(seen).toEqual([turn]);
    expect(turn).toMatchObject({ key: 'claude:s1', source: 'claude', project, session: 's1', prompt: 'Fix the jump', roles: ['dev', 'qa'], runs: { dev: 1, qa: 1 }, counts: { commands: 2, edits: 1, errors: 1 } });
    expect(turn.models).toEqual({ opus: { input: 300, output: 40, cacheRead: 0, cacheWrite: 0, turns: 0 } });
    expect(turn.milestones.map((m) => m.kind)).toEqual(['prompt', 'start', 'error', 'finish', 'start', 'finish', 'stop']);
    expect(turn.milestones[5]).toMatchObject({ role: 'qa', verdict: 'pass' });
    expect(store.recentTurns(80)).toEqual([turn]);
  });

  it('lists the Coordinator when no role ran, closes on session end and on a new prompt', () => {
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Question' });
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Another' });
    claude({ hook_event_name: 'SessionEnd', reason: 'exit' });
    expect(store.turns.map((x) => [x.prompt, x.roles, !!x.unfinished])).toEqual([
      ['Question', ['coordinator'], true],
      ['Another', ['coordinator'], false],
    ]);
  });

  it('waits for running subagents after the agent stops', () => {
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Background' });
    claude({ hook_event_name: 'SubagentStart', agent_id: 'b1', agent_type: 'dev' });
    claude({ hook_event_name: 'Stop' });
    expect(store.turns).toHaveLength(0);
    claude({ hook_event_name: 'SubagentStop', agent_id: 'b1', agent_type: 'dev' });
    expect(store.turns).toHaveLength(1);
  });

  it('keeps 200 turns and 20 milestones each, rebuilds them from the log and forgets a removed project', () => {
    run();
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'Many' });
    for (let i = 0; i < 30; i++) claude({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: `c${i}` }, error: 'x' });
    claude({ hook_event_name: 'Stop' });
    const many = store.turns.at(-1)!;
    expect(many.milestones).toHaveLength(20);
    expect(many.milestones[0].kind).toBe('prompt');
    expect(many.milestones.at(-1)!.kind).toBe('stop');

    const replay = new Store(home);
    const emitted: Turn[] = [];
    replay.on('turn', (x) => emitted.push(x));
    replay.load();
    expect(replay.turns.map((x) => ({ ...x, id: '' }))).toEqual(store.turns.map((x) => ({ ...x, id: '' })));
    expect(emitted).toEqual([]);

    for (let i = 0; i < 210; i++) {
      claude({ hook_event_name: 'UserPromptSubmit', prompt: `p${i}` }, 'ring');
      claude({ hook_event_name: 'Stop' }, 'ring');
    }
    expect(store.turns).toHaveLength(200);
    expect(store.turns.at(-1)!.prompt).toBe('p209');
    store.forget(project);
    expect(store.turns).toEqual([]);
    expect(readFileSync(join(home, 'events.jsonl'), 'utf8').trim()).toBe('');
  });
});
