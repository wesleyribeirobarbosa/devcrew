import { beforeEach, describe, expect, it } from 'vitest';
import { getCard, readBoard } from '../src/board.js';
import { init } from '../src/init.js';
import { AutoBoard, verdict } from '../src/server/autoboard.js';
import { Store } from '../src/server/store.js';
import { isolateHome, tempDir } from './helpers.js';

let project: string;
let store: Store;

beforeEach(() => {
  const home = isolateHome();
  project = tempDir();
  init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
  store = new Store(home);
  const auto = new AutoBoard();
  store.on('event', (e) => e.session && auto.handle(e, store.sessions.get(`${e.source}:${e.session}`)));
});

const claude = (data: Record<string, unknown>) =>
  store.ingest({ tool: 'claude', projectDir: project, data: { session_id: 's1', cwd: project, ...data } });
const prompt = (text: string) => claude({ hook_event_name: 'UserPromptSubmit', prompt: text });
const start = (role: string) => claude({ hook_event_name: 'SubagentStart', agent_id: role, agent_type: role });
const stop = (role: string, message = '') => claude({ hook_event_name: 'SubagentStop', agent_id: role, agent_type: role, last_assistant_message: message });
const turnEnd = () => claude({ hook_event_name: 'Stop' });
const cards = () => readBoard(project).cards;

describe('automatic board', () => {
  it('leaves questions to the intern and creates no card', () => {
    const e = prompt('How does the save system work?');
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: `${project}/src/save.js` } });
    turnEnd();
    expect(e?.role).toBe('intern');
    expect(store.recentEvents().every((x) => x.role === 'intern')).toBe(true);
    expect(cards()).toEqual([]);
  });

  it('runs a card through dev and QA: create, review, done', () => {
    prompt('The jump feels floaty on mobile, fix it');
    start('dev');
    expect(cards()).toMatchObject([{ id: 'C-001', title: 'The jump feels floaty on mobile, fix it', status: 'doing', assignee: 'dev' }]);
    const edit = claude({ hook_event_name: 'PostToolUse', agent_id: 'dev', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: 'a.js' } });
    expect(edit?.role).toBe('dev');
    stop('dev', 'Changed physics.js');
    expect(getCard(project, 'C-001').status).toBe('review');
    start('qa');
    expect(getCard(project, 'C-001').status).toBe('qa');
    stop('qa', 'All criteria checked.\nVERDICT: pass');
    const card = getCard(project, 'C-001');
    expect(card.status).toBe('done');
    expect(card.history.map((h) => h.to)).toEqual(['doing', 'review', 'qa', 'done']);
  });

  it('sends the card back when QA fails, and counts the rejection', () => {
    prompt('Add a pause menu');
    start('dev');
    stop('dev');
    start('qa');
    stop('qa', 'Resume does not work on mobile.\nVERDICT: fail');
    let card = getCard(project, 'C-001');
    expect(card).toMatchObject({ status: 'doing', assignee: 'dev', rejections: 1 });
    expect(card.comments.at(-1)).toMatchObject({ author: 'qa' });
    start('dev');
    stop('dev');
    start('qa');
    stop('qa', 'VERDICT: pass');
    card = getCard(project, 'C-001');
    expect(card.status).toBe('done');
    expect(cards()).toHaveLength(1);
  });

  it('plans with the tech lead and scopes with the PO', () => {
    prompt('Daily challenge mode');
    start('po');
    expect(getCard(project, 'C-001').status).toBe('backlog');
    stop('po');
    expect(getCard(project, 'C-001').status).toBe('todo');
    start('tech-lead');
    expect(getCard(project, 'C-001').status).toBe('todo');
    stop('tech-lead');
    start('dev');
    expect(getCard(project, 'C-001').status).toBe('doing');
  });

  it('finishes handed-over work when the turn ends without QA', () => {
    prompt('Rename the button to Play');
    start('dev');
    stop('dev');
    turnEnd();
    expect(getCard(project, 'C-001').status).toBe('done');
  });

  it('cancels the open card when the user drops it', () => {
    prompt('Add online leaderboards');
    start('dev');
    prompt('esquece isso, cancela');
    expect(getCard(project, 'C-001').status).toBe('cancelled');
  });

  it('picks up an existing card mentioned in the prompt', () => {
    prompt('Work on the jump');
    start('dev');
    stop('dev');
    turnEnd();
    store.ingest({ tool: 'claude', projectDir: project, data: { session_id: 's2', cwd: project, hook_event_name: 'UserPromptSubmit', prompt: 'QA found more on C-001, reopen it' } });
    expect(getCard(project, 'C-001').status).toBe('done');
    store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', workspace_roots: [project], hook_event_name: 'subagentStart', subagent_type: 'qa', task: 'Verify C-002' } });
    expect(cards()).toHaveLength(2);
  });

  it('tracks Kiro spec tasks', () => {
    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k', cwd: project, spec_name: 'boss', task_name: 'Music layer', ...data } });
    kiro({ hook_event_name: 'PreTaskExec' });
    expect(cards()).toMatchObject([{ title: 'boss: Music layer', status: 'doing' }]);
    kiro({ hook_event_name: 'PostTaskExec', task_success: true });
    expect(cards()).toMatchObject([{ status: 'done' }]);
  });

  it('reads QA verdicts', () => {
    expect(verdict('ok\nVERDICT: pass')).toBe('pass');
    expect(verdict('VERDICT: pass\nre-check\n**VERDICT: FAIL**')).toBe('fail');
    expect(verdict('nothing')).toBeNull();
  });

  it('counts the tokens every role spends on a card while it is open', () => {
    const t = (input: number, output = 0) => ({ input, output, cacheRead: 0, cacheWrite: 0, turns: 1 });
    const usage = (input: number, output = 0) =>
      store.add({ id: `u${input}`, at: Date.now(), source: 'claude', kind: 'usage', project, session: 's1', role: null, title: 'Usage', models: { 'claude-opus-5-5': t(input, output) } });
    prompt('Add a pause menu');
    usage(100);
    start('tech-lead');
    usage(300);
    expect(getCard(project, 'C-001').status).toBe('todo');
    expect(getCard(project, 'C-001').tokens['claude-opus-5-5']).toMatchObject({ input: 200 });
    stop('tech-lead');
    start('dev');
    usage(1000, 50);
    stop('dev');
    expect(getCard(project, 'C-001').status).toBe('review');
    usage(1200, 80);
    start('qa');
    stop('qa', 'VERDICT: pass');
    usage(5000, 500);
    const card = getCard(project, 'C-001');
    expect(card.status).toBe('done');
    expect(card.tokens['claude-opus-5-5']).toMatchObject({ input: 1100, output: 80 });
  });
});
