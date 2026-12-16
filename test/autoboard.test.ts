import { beforeEach, describe, expect, it } from 'vitest';
import { statSync } from 'node:fs';
import { boardFile, createCard, getCard, readBoard, updateCard } from '../src/board.js';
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
  it('leaves questions to the coordinator and creates no card', () => {
    const e = prompt('How does the save system work?');
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: `${project}/src/save.js` } });
    turnEnd();
    expect(e?.role).toBe('coordinator');
    expect(store.recentEvents().every((x) => x.role === 'coordinator')).toBe(true);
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

  it('does not cancel on cancel words inside a subagent hand-back or a long report', () => {
    prompt('Add online leaderboards');
    start('dev');
    prompt('<agent-message from="dev" [Subagent hand-back]>triggers are reverted on abort; cancel the timer</agent-message>');
    prompt(`Done. ${'Details of the change. '.repeat(12)} We can cancel the old path later.`);
    prompt('please abort the retry loop in the client');
    expect(getCard(project, 'C-001').status).not.toBe('cancelled');
  });

  it('cancels on a Portuguese cancel phrase that ends in an accented letter', () => {
    prompt('Add online leaderboards');
    start('dev');
    prompt('deixa pra lá');
    expect(getCard(project, 'C-001').status).toBe('cancelled');
  });

  it('does not cancel when a cancel word is only part of a longer word', () => {
    prompt('Add online leaderboards');
    start('dev');
    prompt('cancelamento de pedidos');
    prompt('esquecemos o logo');
    expect(getCard(project, 'C-001').status).not.toBe('cancelled');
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

  it('gives a card to work the main agent does itself, and hands it back at the end of the turn', () => {
    prompt('Write the security scan scripts');
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: `${project}/scan.sh` } });
    expect(cards()).toMatchObject([{ id: 'C-001', status: 'doing', assignee: 'coordinator' }]);
    turnEnd();
    expect(getCard(project, 'C-001')).toMatchObject({ status: 'review', assignee: 'coordinator' });
    prompt('Also the port scanner');
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: `${project}/ports.py` } });
    expect(getCard(project, 'C-001').status).toBe('doing');
    turnEnd();
    prompt('What does it check?');
    turnEnd();
    expect(getCard(project, 'C-001').status).toBe('done');
    expect(cards()).toHaveLength(1);
  });

  it('opens a card for a generic subagent doing work, not for one that only looks around', () => {
    prompt('How is auth done?');
    start('Explore');
    stop('Explore');
    expect(cards()).toEqual([]);
    prompt('Collect the dependency CVEs');
    start('general-purpose');
    expect(cards()).toMatchObject([{ status: 'doing', assignee: 'coordinator' }]);
  });

  it('runs Kiro subagents through the board, though Kiro reports them only when done', () => {
    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k1', cwd: project, ...data } });
    kiro({ hook_event_name: 'UserPromptSubmit', prompt: 'Scan the server for vulnerabilities' });
    kiro({ hook_event_name: 'PostToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'security', prompt: 'scan' }, tool_response: 'High: SSH open to the world.\nVERDICT: fail' });
    const card = getCard(project, 'C-001');
    expect(card).toMatchObject({ title: 'Scan the server for vulnerabilities', status: 'doing', assignee: 'dev', rejections: 1 });
    expect(card.comments[0].text).toMatch(/SSH open/);
    kiro({ hook_event_name: 'PostToolUse', tool_name: 'fs_write', tool_input: { path: `${project}/x.js` } });
    expect(store.recentEvents().at(-1)?.kind).toBe('file.edit');
  });

  it('never leaves an open card without a role', () => {
    const c = createCard(project, { title: 'From the MCP', status: 'doing' });
    expect(c.assignee).toBe('dev');
    expect(updateCard(project, c.id, { status: 'qa' }).assignee).toBe('qa');
  });

  it('marks a session waiting for approval until something else happens in it', () => {
    prompt('Deploy it');
    claude({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm run deploy' } });
    const s = () => store.sessions.get('claude:s1')!;
    expect(s().waiting).toBe('Waiting for approval: npm run deploy');
    expect(claude({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' })).toBeNull();
    expect(s().waiting).toBeTruthy();
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm run deploy' } });
    expect(s().waiting).toBeNull();
    claude({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    expect(s().waiting).toMatch(/permission/);
  });

  it('finds the QA verdict in a long reply, in every editor', () => {
    const long = (v: string) => `${'Criterion checked, works on mobile and desktop. '.repeat(60)}\nVERDICT: ${v}`;
    prompt('Add a pause menu');
    start('qa');
    stop('qa', long('pass'));
    expect(getCard(project, 'C-001')).toMatchObject({ status: 'done' });
    expect(getCard(project, 'C-001').history.at(-1)).toMatchObject({ by: 'qa', note: 'QA passed' });

    const cursor = (data: Record<string, unknown>) => store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', workspace_roots: [project], ...data } });
    cursor({ hook_event_name: 'beforeSubmitPrompt', prompt: 'Check the save system' });
    cursor({ hook_event_name: 'subagentStart', subagent_type: 'qa' });
    cursor({ hook_event_name: 'subagentStop', subagent_type: 'qa', summary: long('fail') });
    const c2 = getCard(project, 'C-002');
    expect(c2).toMatchObject({ status: 'doing', rejections: 1 });
    expect(c2.comments[0].text).toMatch(/VERDICT: fail$/);

    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k9', cwd: project, ...data } });
    kiro({ hook_event_name: 'UserPromptSubmit', prompt: 'Verify the release' });
    kiro({ hook_event_name: 'PreToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'qa' } });
    kiro({ hook_event_name: 'PostToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'qa' }, tool_response: long('pass') });
    expect(getCard(project, 'C-002')).toMatchObject({ status: 'done', session: 'kiro:k9' });
    expect(cards()).toHaveLength(2);
  });

  it('gives a Kiro subagent its own tool calls once its PreToolUse start is reported', () => {
    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k2', cwd: project, ...data } });
    const sub = (hook: string, extra: Record<string, unknown> = {}) => kiro({ hook_event_name: hook, tool_name: 'invoke_sub_agent', tool_input: { name: 'dev', prompt: 'build it' }, ...extra });
    kiro({ hook_event_name: 'UserPromptSubmit', prompt: 'Build the five levels' });
    expect(kiro({ hook_event_name: 'PreToolUse', tool_name: 'fs_write', tool_input: { path: `${project}/x.js` } })).toBeNull();
    sub('PreToolUse');
    expect(getCard(project, 'C-001')).toMatchObject({ status: 'doing', assignee: 'dev' });
    sub('PreToolUse');
    sub('PreToolUse');
    const edit = kiro({ hook_event_name: 'PostToolUse', tool_name: 'fs_write', tool_input: { path: `${project}/x.js` } });
    expect(edit).toMatchObject({ kind: 'file.edit', role: 'dev' });
    sub('PostToolUse', { tool_response: 'level 1 done' });
    expect(kiro({ hook_event_name: 'PostToolUse', tool_name: 'execute_bash', tool_input: { command: 'npm test' } })?.role).toBe('dev');
    sub('PostToolUse', { tool_response: 'level 2 done' });
    sub('PostToolUse', { tool_response: 'level 3 done' });
    expect(kiro({ hook_event_name: 'PostToolUse', tool_name: 'read_file', tool_input: { path: `${project}/x.js` } })?.role).toBe('coordinator');
    // A real start: no start made up at the end, so the card is not pulled back to doing.
    expect(getCard(project, 'C-001').history.map((h) => h.to)).toEqual(['doing', 'review']);
  });

  it('closes every card the turn handed over, not only the latest', async () => {
    const key = 'claude:s1';
    createCard(project, { title: 'Level 1', status: 'review', assignee: 'dev', session: key });
    createCard(project, { title: 'Level 2', status: 'qa', assignee: 'qa', session: key });
    createCard(project, { title: 'Other session', status: 'review', assignee: 'dev', session: 'claude:other' });
    await new Promise((r) => setTimeout(r, 5));
    createCard(project, { title: 'Glue code', status: 'doing', assignee: 'coordinator', session: key });
    prompt('Finish the levels');
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: `${project}/glue.js` } });
    turnEnd();
    expect(cards().map((c) => [c.title, c.status])).toEqual([
      ['Level 1', 'done'],
      ['Level 2', 'done'],
      ['Other session', 'review'],
      ['Glue code', 'review'],
    ]);
  });

  it('records the models, tokens and roles of each stage of a card', () => {
    const t = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
    let n = 0;
    const usage = (models: Record<string, number>) =>
      store.add({ id: `u${++n}`, at: Date.now(), source: 'claude', kind: 'usage', project, session: 's1', role: null, title: 'Usage', models: Object.fromEntries(Object.entries(models).map(([m, i]) => [m, t(i)])) });
    prompt('Add a pause menu');
    usage({ opus: 100 });
    start('dev');
    usage({ opus: 300, sonnet: 1000 });
    claude({ hook_event_name: 'PostToolUse', agent_id: 'dev', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: 'a.js' } });
    claude({ hook_event_name: 'SubagentStop', agent_id: 'dev', agent_type: 'dev', model: 'haiku', last_assistant_message: 'done' });
    start('qa');
    usage({ opus: 300, sonnet: 1500 });
    stop('qa', 'VERDICT: pass');
    const st = getCard(project, 'C-001').stages;
    expect(st.doing?.roles).toEqual(['dev']);
    expect(Object.keys(st.doing!.models).sort()).toEqual(['haiku', 'opus', 'sonnet']);
    expect(st.doing!.models.opus.input).toBe(200);
    expect(st.doing!.models.sonnet.input).toBe(1000);
    expect(st.doing!.models.haiku.input).toBe(0);
    expect(st.qa).toMatchObject({ roles: ['qa'], models: { sonnet: { input: 500 } } });
    expect(st.review).toBeUndefined();

    // Cursor gives a subagent's model without tokens: the model is listed with zero.
    const cursor = (data: Record<string, unknown>) => store.ingest({ tool: 'cursor', data: { conversation_id: 'c5', workspace_roots: [project], ...data } });
    cursor({ hook_event_name: 'beforeSubmitPrompt', prompt: 'Check the menu' });
    cursor({ hook_event_name: 'subagentStart', subagent_type: 'qa', subagent_model: 'gpt-5' });
    expect(getCard(project, 'C-002').stages.qa).toEqual({ roles: ['qa'], models: { 'gpt-5': { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 } } });
  });

  it('uses the model selected in Kiro for Kiro cards, and none when it is unknown', () => {
    const run = (session: string) => {
      const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: session, cwd: project, ...data } });
      kiro({ hook_event_name: 'UserPromptSubmit', prompt: `Work ${session}` });
      kiro({ hook_event_name: 'PreToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } });
      kiro({ hook_event_name: 'PostToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' }, tool_response: 'done' });
    };
    run('k7');
    expect(getCard(project, 'C-001').stages.doing).toEqual({ roles: ['dev'], models: {} });
    const auto = new AutoBoard([], { kiroModel: () => 'claude-sonnet-4.5' });
    store.on('event', (e) => e.session && auto.handle(e, store.sessions.get(`${e.source}:${e.session}`)));
    run('k8');
    expect(getCard(project, 'C-002').stages.doing?.models).toHaveProperty('claude-sonnet-4.5');
  });

  it('records each visit to a column on its own: QA rejection, then pass', () => {
    const t = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
    let n = 0;
    const usage = (models: Record<string, number>) =>
      store.add({ id: `v${++n}`, at: Date.now(), source: 'claude', kind: 'usage', project, session: 's1', role: null, title: 'Usage', models: Object.fromEntries(Object.entries(models).map(([m, i]) => [m, t(i)])) });
    prompt('Add a pause menu');
    usage({ opus: 100 });
    start('dev');
    usage({ opus: 300 });
    claude({ hook_event_name: 'SubagentStop', agent_id: 'dev', agent_type: 'dev', model: 'haiku', last_assistant_message: 'done' });
    start('qa');
    stop('qa', 'VERDICT: fail');
    start('dev');
    usage({ opus: 350, sonnet: 40 });
    claude({ hook_event_name: 'SubagentStop', agent_id: 'dev', agent_type: 'dev', model: 'sonnet', last_assistant_message: 'fixed' });
    start('qa');
    stop('qa', 'VERDICT: pass');
    let card = getCard(project, 'C-001');
    expect(card.history.map((h) => h.to)).toEqual(['doing', 'review', 'qa', 'doing', 'review', 'qa', 'done']);
    const [d1, , q1, d2, , q2, done] = card.history;
    expect(d1.work).toMatchObject({ roles: ['dev'], editors: ['claude'] });
    // haiku was only noted (no tokens): it is not kept in the visit's history.
    expect(Object.keys(d1.work!.models).sort()).toEqual(['opus']);
    expect(d1.work!.models.opus.input).toBe(200);
    expect(d2.work).toMatchObject({ roles: ['dev'], editors: ['claude'] });
    expect(Object.keys(d2.work!.models).sort()).toEqual(['opus', 'sonnet']);
    expect(d2.work!.models.opus.input).toBe(50);
    expect(d2.work!.models.sonnet.input).toBe(40);
    expect(q1.work?.roles).toEqual(['qa']);
    expect(q2.work?.roles).toEqual(['qa']);
    expect(done.work).toBeUndefined();
    // Stages still merge both visits, as before.
    expect(card.stages.doing!.models.opus.input).toBe(250);
    // Nothing is recorded once the card is done.
    usage({ opus: 900, sonnet: 40 });
    card = getCard(project, 'C-001');
    expect(card.history.at(-1)!.work).toBeUndefined();
    expect(card.tokens.opus.input).toBe(250);
  });

  it('moves session to Grok Build when the prompt names a card started in Kiro', () => {
    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k1', cwd: project, ...data } });
    kiro({ hook_event_name: 'UserPromptSubmit', prompt: 'Fix the jump on mobile' });
    kiro({ hook_event_name: 'PreToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } });
    expect(getCard(project, 'C-001')).toMatchObject({ status: 'doing', assignee: 'dev', session: 'kiro:k1' });

    const cursor = (data: Record<string, unknown>) => store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', workspace_roots: [project], ...data } });
    cursor({ hook_event_name: 'beforeSubmitPrompt', prompt: 'Pick up C-001 and finish the fix' });
    expect(getCard(project, 'C-001').session).toBe('cursor:c1');
    expect(getCard(project, 'C-001').history.some((h) => h.note === 'picked up in Grok Build')).toBe(true);
  });

  it('adopts the only open card from another editor when Grok Build edits without a card id', () => {
    const kiro = (data: Record<string, unknown>) => store.ingest({ tool: 'kiro', data: { session_id: 'k1', cwd: project, ...data } });
    kiro({ hook_event_name: 'UserPromptSubmit', prompt: 'Fix the jump on mobile' });
    kiro({ hook_event_name: 'PreToolUse', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } });
    expect(getCard(project, 'C-001').session).toBe('kiro:k1');

    const cursor = (data: Record<string, unknown>) => store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', workspace_roots: [project], ...data } });
    cursor({ hook_event_name: 'afterFileEdit', file_path: `${project}/physics.js` });
    const card = getCard(project, 'C-001');
    expect(card.session).toBe('cursor:c1');
    expect(card.history.some((h) => /Grok Build/.test(h.note ?? ''))).toBe(true);
    expect(cards()).toHaveLength(1);
  });

  it('does not adopt when several open cards belong to other sessions', () => {
    createCard(project, { title: 'Kiro task A', status: 'doing', assignee: 'dev', session: 'kiro:k1' });
    createCard(project, { title: 'Kiro task B', status: 'doing', assignee: 'dev', session: 'kiro:k2' });
    const cursor = (data: Record<string, unknown>) => store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', workspace_roots: [project], ...data } });
    cursor({ hook_event_name: 'afterFileEdit', file_path: `${project}/x.js` });
    expect(getCard(project, 'C-001').session).toBe('kiro:k1');
    expect(getCard(project, 'C-002').session).toBe('kiro:k2');
    expect(cards()).toHaveLength(2);
    expect(cards()).toMatchObject([
      { id: 'C-001', session: 'kiro:k1' },
      { id: 'C-002', session: 'kiro:k2' },
    ]);
  });

  it('routes Cursor subagent edits through the parent session and closes the card on stop', () => {
    const cursor = (id: string, data: Record<string, unknown>) =>
      store.ingest({ tool: 'cursor', data: { conversation_id: id, workspace_roots: [project], ...data } });
    cursor('parent', { hook_event_name: 'beforeSubmitPrompt', prompt: 'Fix floaty jump' });
    cursor('parent', { hook_event_name: 'subagentStart', subagent_type: 'dev', subagent_id: 'tool_1' });
    cursor('child', { hook_event_name: 'afterFileEdit', file_path: `${project}/physics.js` });
    expect(cards()).toMatchObject([{ title: 'Fix floaty jump', status: 'doing', assignee: 'dev' }]);
    expect(cards()).toHaveLength(1);
    cursor('parent', { hook_event_name: 'stop' });
    expect(getCard(project, 'C-001').status).toBe('done');
  });

  it('drops Cursor afterFileEdit outside the workspace root', () => {
    const e = store.ingest({
      tool: 'cursor',
      data: {
        conversation_id: 'c1',
        workspace_roots: [project],
        hook_event_name: 'afterFileEdit',
        file_path: '/home/x/.cursor/projects/p/assets/img.png',
      },
    });
    expect(e).toBeNull();
    expect(cards()).toHaveLength(0);
  });

  it('writes the board only when a visit learns something new', () => {
    prompt('Add a pause menu');
    start('dev');
    const ino = () => statSync(boardFile(project)).ino;
    const edit = () => claude({ hook_event_name: 'PostToolUse', agent_id: 'dev', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: 'a.js' } });
    edit();
    const before = ino();
    for (let i = 0; i < 5; i++) edit();
    expect(ino()).toBe(before);
    expect(getCard(project, 'C-001').history.at(-1)!.work).toMatchObject({ roles: ['dev'], editors: ['claude'] });
  });
});

