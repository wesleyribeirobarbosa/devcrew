// The dashboard's model (web/js/model.js): plain JS with no DOM, so it runs here under node.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-ignore: plain JS module of the dashboard
import * as M from '../web/js/model.js';

const role = (id: string, title: string, short: string, color: string, extra: Record<string, unknown> = {}) => ({ id, name: id, title, short, color, readonly: false, main: false, ...extra });
const ROLES = [role('po', 'Product Owner', 'PO', '#ffb22e'), role('tech-lead', 'Tech Lead', 'TL', '#8b5cff'), role('dev', 'Developer', 'DEV', '#05f5ff'), role('qa', 'QA Engineer', 'QA', '#b6ff3b'), role('coordinator', 'Coordinator', 'COO', '#ff5fa2', { main: true })];
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
const iso = (t: number) => new Date(t).toISOString();
const P = { id: 'app', name: 'app', path: '/code/app' };
let n = 0;
const ev = (e: Record<string, unknown>) => ({ id: `e${++n}`, source: 'claude', session: 's1', project: P.path, role: null, title: String(e.kind), at: Date.now(), ...e });
const snapshot = (extra: Record<string, unknown> = {}) => M.loadSnapshot({ projects: [P], boards: { app: { version: 1, next: 1, cards: [] } }, roles: {}, defaultRoles: ROLES, sessions: [], events: [], turns: [], limits: {}, ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  M.resetState();
  M.hooks.invalidate = () => {};
  M.hooks.handoff = () => {};
});
afterEach(() => vi.useRealTimers());

describe('hub environments', () => {
  it('merges primary and peer panels when filter is all', () => {
    snapshot({
      panels: [{ id: 'p1', name: 'WSL team', teamTemplateId: 'software-delivery', projectIds: [] }],
      environments: {
        primary: { id: 'primary', label: 'WSL', panels: [], projects: [], boards: {}, panelRoles: {}, roles: {}, sessions: [], writable: true },
        peer: {
          id: 'peer',
          label: 'Windows',
          writable: false,
          panels: [{ id: 'p2', name: 'Win team', teamTemplateId: 'software-delivery', projectIds: [] }],
          projects: [],
          boards: {},
          panelRoles: {},
          roles: {},
          sessions: [],
        },
      },
    });
    expect(M.hubPanelsForFilter()).toHaveLength(2);
    M.setHubEnvFilter('primary');
    expect(M.hubPanelsForFilter()).toHaveLength(1);
    expect(M.hubPanelsForFilter()[0].envId).toBe('primary');
    M.setHubEnvFilter('peer');
    expect(M.hubPanelsForFilter()[0].envId).toBe('peer');
  });
});

describe('stream reducers', () => {
  it('receives projects, limits, boards and finished turns', () => {
    snapshot();
    M.receive('projects', [P, { id: 'old', name: 'old', path: '/code/old', archived: true }]);
    expect(M.state.projects).toHaveLength(2);
    expect(M.projectColor('app')).not.toBe(M.projectColor('old'));
    M.receive('limits', { claude: { meters: [{ label: 'Week', percent: 80 }] } });
    expect(M.state.limits.claude.meters[0].percent).toBe(80);
    M.receive('turn', { id: 't1', key: 'claude:s1', source: 'claude', project: P.path, prompt: 'x', startedAt: T0 - 5000, endedAt: T0, roles: [], runs: {}, cards: [], counts: { commands: 0, edits: 0, errors: 0 }, models: {}, milestones: [] });
    M.receive('turn', { id: 't1' });
    expect(M.state.turns).toHaveLength(1);
    expect(M.turnRoles(M.state.turns[0])).toEqual([{ role: 'coordinator', n: 1 }]);
  });

  it('detects waiting sessions until anything else happens', () => {
    snapshot();
    M.receive('crew', ev({ kind: 'prompt', title: 'go' }));
    M.receive('crew', ev({ kind: 'waiting', title: 'Waiting for approval: rm' }));
    expect(M.waitingSessions().map((s: any) => s.key)).toEqual(['claude:s1']);
    expect(M.waitingIn(P.path)).toBe(true);
    M.receive('crew', ev({ kind: 'tool', title: 'Run rm' }));
    expect(M.waitingSessions()).toHaveLength(0);
  });

  it('reads the intern as the coordinator', () => {
    snapshot();
    expect(M.canonRole('intern')).toBe('coordinator');
    M.receive('crew', ev({ kind: 'tool', title: 'x', role: 'intern' }));
    expect(M.state.events.at(-1).role).toBe('coordinator');
  });
});

describe('instances per role', () => {
  const dev = () => M.roleById('dev');
  const coo = () => M.roleById('coordinator');

  it('counts parallel Claude subagents by their ids and attributes their tool calls', () => {
    snapshot();
    M.receive('crew', ev({ kind: 'prompt', title: 'Do C-001 and C-002' }));
    expect(M.instances(coo())).toHaveLength(1);
    M.receive('crew', ev({ kind: 'subagent.start', role: 'dev', agent: 'a1', card: 'C-001', model: 'claude-sonnet-4-5' }));
    M.receive('crew', ev({ kind: 'subagent.start', role: 'dev', agent: 'a2', card: 'C-002' }));
    M.receive('crew', ev({ kind: 'file.edit', title: 'Edit a.ts', agent: 'a1', role: 'dev' }));
    const list = M.instances(dev());
    expect(list.map((i: any) => [i.id, i.card, i.last])).toEqual([
      ['a1', 'app/C-001', 'Edit a.ts'],
      ['a2', 'app/C-002', ''],
    ]);
    expect(M.doingNow(list[1])).toBe('not reported by Claude Code');
    expect(M.instances(coo())).toHaveLength(0);
    expect(M.roleStatus(dev()).text).toBe('2 active · 1 project');
    M.receive('crew', ev({ kind: 'subagent.stop', role: 'dev', agent: 'a1' }));
    expect(M.instances(dev()).map((i: any) => i.id)).toEqual(['a2']);
  });

  it('pairs Grok Build (cursor) subagents without ids in order, and shows the Coordinator after the handover gap', () => {
    snapshot();
    const c = (e: Record<string, unknown>) => M.receive('crew', ev({ source: 'cursor', session: 'k', ...e }));
    c({ kind: 'prompt', title: 'go' });
    c({ kind: 'subagent.start', role: 'dev' });
    c({ kind: 'subagent.start', role: 'dev' });
    expect(M.instances(dev()).map((i: any) => i.id)).toEqual(['dev#1', 'dev#2']);
    c({ kind: 'tool', title: 'Read x' });
    expect(M.doingNow(M.instances(dev())[0])).toBe('not reported by Grok Build');
    c({ kind: 'subagent.stop', role: 'dev' });
    c({ kind: 'subagent.stop', role: 'dev' });
    expect(M.instances(dev())).toHaveLength(0);
    // Right after the last role stopped, the main agent is only passing the work on.
    expect(M.instances(coo())).toHaveLength(0);
    vi.setSystemTime(T0 + 3000);
    expect(M.instances(coo())).toHaveLength(1);
  });

  it('takes instances from the snapshot, and stations follow custom roles', () => {
    snapshot({
      roles: { app: [...ROLES, role('designer', 'Designer', 'DSG', '#123456')] },
      sessions: [{ key: 'claude:s9', source: 'claude', id: 's9', project: P.path, startedAt: T0 - 60000, lastAt: T0 - 1000, ended: false, busy: true, active: ['designer', 'dev'], models: {}, model: null, agents: [{ id: 'x', role: 'designer', startedAt: T0 - 50000, lastAt: T0 - 1000 }, { id: 'y', role: 'dev', startedAt: T0 - 40000, lastAt: T0 - 1000, last: 'Run npm test' }] }],
    });
    expect(M.scopeRoles().map((r: any) => r.id)).toEqual(['po', 'tech-lead', 'dev', 'qa', 'designer', 'coordinator']);
    expect(M.instances(M.roleById('designer'))).toHaveLength(1);
    expect(M.instances(dev())[0].last).toBe('Run npm test');
    expect(M.roleById('nobody')).toBeNull();
  });
});

describe('handoffs from board diffs', () => {
  const card = (status: string, assignee: string) => ({ id: 'C-001', title: 't', status, assignee, history: [{ at: iso(T0), from: null, to: status, by: assignee }], comments: [], acceptance: [], tokens: {}, stages: {}, createdAt: iso(T0), updatedAt: iso(T0) });
  const board = (c: unknown) => ({ version: 1, next: 2, cards: [c] });

  it('finds moves and assignee changes between two boards', () => {
    const d = M.diffBoards(board(card('doing', 'dev')), board(card('qa', 'qa')));
    expect(d.moved.map((m: any) => [m.from, m.to])).toEqual([['doing', 'qa']]);
    expect(d.handoffs).toEqual([{ from: 'dev', to: 'qa', card: 'C-001' }]);
    expect(M.diffBoards(board(card('doing', 'dev')), board(card('doing', 'dev'))).handoffs).toEqual([]);
  });

  it('walks only for live board messages: never for the first board or a snapshot', () => {
    const seen: unknown[] = [];
    M.hooks.handoff = (...a: unknown[]) => seen.push(a);
    M.loadSnapshot({ projects: [P], boards: {}, roles: {}, defaultRoles: ROLES, sessions: [], events: [], turns: [], limits: {} });
    M.receive('board', { project: 'app', board: board(card('doing', 'dev')) }); // first board of the project
    expect(seen).toHaveLength(0);
    M.receive('board', { project: 'app', board: board(card('qa', 'qa')) });
    expect(seen).toEqual([['dev', 'qa', 'C-001']]);
    expect(M.state.milestones.at(-1)).toMatchObject({ kind: 'card.move', card: 'app/C-001', title: 'C-001 doing → qa' });
    // A reconnect: the snapshot replaces the boards without a walker.
    M.loadSnapshot({ projects: [P], boards: { app: board(card('done', 'qa')) }, roles: {}, defaultRoles: ROLES, sessions: [], events: [], turns: [], limits: {} });
    expect(seen).toHaveLength(1);
  });
});

describe('card flow', () => {
  const tok = (k: number) => ({ input: k, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
  const h = (min: number, from: string | null, to: string, by: string, work?: unknown, note?: string) => ({ at: iso(T0 + min * 60000), from, to, by, ...(note ? { note } : {}), ...(work ? { work } : {}) });
  const base = { id: 'C-001', title: 't', assignee: 'qa', comments: [], acceptance: [], tokens: {}, createdAt: iso(T0), updatedAt: iso(T0) };

  it('builds one node per column with a QA return edge and per-visit work', () => {
    const w = (roles: string[], k: number) => ({ roles, editors: ['claude'], models: { sonnet: tok(k) } });
    const card = {
      ...base,
      status: 'done',
      stages: {},
      comments: [{ id: 'k1', author: 'qa', text: 'VERDICT: fail', at: iso(T0 + 21 * 60000) }],
      history: [h(0, null, 'todo', 'coordinator', w(['tech-lead'], 10)), h(10, 'todo', 'doing', 'tech-lead', w(['dev'], 100)), h(20, 'doing', 'qa', 'dev', w(['qa'], 30)), h(22, 'qa', 'doing', 'qa', w(['dev'], 40), 'VERDICT: fail'), h(30, 'doing', 'qa', 'dev', w(['qa'], 5)), h(35, 'qa', 'done', 'qa')],
    };
    const f = M.cardFlow(card);
    expect(f.nodes.map((x: any) => x.stage)).toEqual(['todo', 'doing', 'qa', 'done']);
    expect(f.path).toBe('todo → doing → qa ↩ doing → qa → done');
    const back = f.edges.filter((e: any) => e.back);
    expect(back).toEqual([expect.objectContaining({ a: 2, b: 1, label: 'QA rejected', steps: [3] })]);
    const doing = f.nodes[1];
    expect(doing.visits.map((v: any) => v.work.models.sonnet.input)).toEqual([100, 40]);
    expect(doing.tokens).toBe(140);
    expect(doing.legacy).toBe(false);
    expect(f.nodes[2].visits[0].comments).toHaveLength(1);
    expect(f.total).toBe(35 * 60000);
  });

  it('reads cards from before 0.11: stages for single visits, marked totals for repeated ones', () => {
    const card = {
      ...base,
      status: 'qa',
      stages: { todo: { roles: ['tech-lead'], models: { opus: tok(7) } }, doing: { roles: ['dev'], models: { sonnet: tok(90) } }, qa: { roles: ['qa'], models: { opus: tok(3) } } },
      // Mixed: the last visit to doing and to qa were recorded with 0.11.
      history: [h(0, null, 'todo', 'po'), h(5, 'todo', 'doing', 'tech-lead'), h(9, 'doing', 'qa', 'dev'), h(12, 'qa', 'doing', 'qa', undefined, 'VERDICT: fail'), h(15, 'doing', 'qa', 'dev', { roles: ['qa'], editors: ['kiro'], models: { opus: tok(2) } })],
    };
    const f = M.cardFlow(card, T0 + 20 * 60000);
    const [todo, doing, qa] = f.nodes;
    expect(todo.legacy).toBe(false);
    expect(todo.tokens).toBe(7);
    expect(todo.visits[0].fromStage).toBe(true);
    expect(doing.legacy).toBe(true);
    expect(doing.tokens).toBe(90);
    expect(qa.legacy).toBe(true);
    expect(qa.tokens).toBe(3);
    expect(qa.visits[1].work.editors).toEqual(['kiro']);
    expect(f.edges.find((e: any) => e.back).label).toBe('QA rejected');
  });
});

describe('Live and History', () => {
  it('keeps a finished turn in Live for the grace period, while History has it from the server', () => {
    snapshot();
    M.receive('crew', ev({ kind: 'prompt', title: 'go', at: T0 }));
    M.receive('crew', ev({ kind: 'tool', title: 'Run ls', at: T0 + 1000 }));
    expect(M.liveRows().map((s: any) => s.key)).toEqual(['claude:s1']);
    expect(M.isBusy(M.state.sessions.get('claude:s1'))).toBe(true);
    vi.setSystemTime(T0 + 5000);
    M.receive('crew', ev({ kind: 'stop', title: 'done', at: T0 + 5000 }));
    M.receive('turn', { id: 'claude:s1:1', key: 'claude:s1', source: 'claude', project: P.path, prompt: 'go', startedAt: T0, endedAt: T0 + 5000, roles: [], runs: {}, cards: [], counts: { commands: 1, edits: 0, errors: 0 }, models: {}, milestones: [] });
    vi.setSystemTime(T0 + 15000);
    expect(M.liveRows().map((s: any) => s.key)).toEqual(['claude:s1']);
    expect(M.inGrace(M.state.sessions.get('claude:s1'))).toBe(true);
    expect(M.historyTurns().map((t: any) => t.id)).toEqual(['claude:s1:1']);
    vi.setSystemTime(T0 + 31000);
    expect(M.liveRows()).toEqual([]);
    expect(M.historyTurns()).toHaveLength(1);
  });

  it('pauses: History shows what had happened, later turns wait', () => {
    snapshot({ turns: [{ id: 'a', key: 'claude:s1', source: 'claude', project: P.path, prompt: 'a', startedAt: T0 - 9000, endedAt: T0 - 8000, roles: ['dev'], runs: { dev: 2 }, counts: { commands: 0, edits: 0, errors: 0 }, models: {}, milestones: [] }] });
    M.pauseActivity();
    M.receive('turn', { id: 'b', key: 'claude:s1', source: 'claude', project: P.path, prompt: 'b', startedAt: T0 - 2000, endedAt: T0 - 1000, roles: [], runs: {}, counts: { commands: 0, edits: 0, errors: 0 }, models: {}, milestones: [] });
    expect(M.historyTurns().map((t: any) => t.id)).toEqual(['a']);
    expect(M.turnRoles(M.historyTurns()[0])).toEqual([{ role: 'dev', n: 2 }]);
    M.resumeActivity();
    expect(M.historyTurns().map((t: any) => t.id)).toEqual(['b', 'a']);
  });

  it('rebuilds the turn in progress from the snapshot events', () => {
    const events = [ev({ kind: 'prompt', title: 'go', at: T0 - 4000 }), ev({ kind: 'tool', title: 'Run ls', at: T0 - 3000 }), ev({ kind: 'file.edit', title: 'Edit a', at: T0 - 2000 })];
    snapshot({ events, sessions: [{ key: 'claude:s1', source: 'claude', id: 's1', project: P.path, startedAt: T0 - 4000, lastAt: T0 - 2000, ended: false, busy: true, active: [], agents: [], models: {}, model: null }] });
    const s = M.state.sessions.get('claude:s1');
    expect(s.turn).toMatchObject({ startedAt: T0 - 4000, tools: 2, edits: 1 });
    expect(s.action).toBe('Edit a');
  });
});

describe('project chips and groups', () => {
  it('shows running and waiting projects in the bar, and groups every project in the popover', () => {
    const projects = [P, { id: 'idle', name: 'idle', path: '/code/idle' }, { id: 'w', name: 'w', path: '/code/w' }, { id: 'dots', name: 'dots', path: '/code/dots', watched: true }, { id: 'old', name: 'old', path: '/code/old', archived: true }];
    snapshot({ projects });
    M.receive('crew', ev({ kind: 'prompt', title: 'go' }));
    M.receive('crew', ev({ kind: 'subagent.start', role: 'dev', agent: 'a' }));
    M.receive('crew', ev({ session: 's2', project: '/code/w', kind: 'waiting', title: 'Waiting for approval: x' }));
    M.receive('crew', ev({ session: 's3', project: '/code/old', kind: 'prompt', title: 'old one' }));
    const chips = M.chipModel();
    expect(chips.map((c: any) => [c.p.id, c.run, c.wait])).toEqual([
      ['app', true, false],
      ['w', false, true],
    ]);
    expect(chips[0].marks.map((m: any) => [m.role.id, m.n])).toEqual([['dev', 1]]);
    const groups = Object.fromEntries(M.projectGroups().map(([id, , list]: any) => [id, list.map((p: any) => p.id)]));
    expect(groups).toEqual({ active: ['app', 'w'], idle: ['idle'], watched: ['dots'], archived: ['old'] });
    // A selected project keeps its chip even when idle; archived projects stay out of the main view.
    M.ui.current = 'idle';
    expect(M.chipModel().map((c: any) => c.p.id)).toEqual(['app', 'idle', 'w']);
    M.ui.current = null;
    expect(M.inScope('/code/old')).toBe(false);
  });
});
