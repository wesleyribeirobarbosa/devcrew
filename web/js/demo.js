/* devcrew dashboard demo: fake data for screenshots, the README GIF and UI checks. Loaded only with ?demo.
   A scripted simulation pushes everything through the same reducer the server stream feeds (receive),
   in the shapes the real server sends. It never calls the API or opens the stream. */
import {
  COL_OWNER, DONE_GRACE_MS, SRC_ORDER, TOK_KEYS, activeCardKeys, boardMilestones, cardByKey, cards, isBusy, isWaiting, openCard, pauseActivity, projectById, projectOfPath,
  esc, receive, running, sessions, state, ui, waitingSessions,
} from './model.js';
import { $, extra, invalidate, renderAll, setHtml, toast } from './view.js';
import { resetFloor } from './floor.js';

// The team as templates/roles/*.md define it, in the shape /api/state sends.
const ROLES = [
  { id: 'po', name: 'po', title: 'Product Owner', short: 'PO', color: '#ffb22e', readonly: true, main: false, modelLevel: 'balanced' },
  { id: 'tech-lead', name: 'tech-lead', title: 'Tech Lead', short: 'TL', color: '#8b5cff', readonly: true, main: false, modelLevel: 'strong' },
  { id: 'dev', name: 'dev', title: 'Developer', short: 'DEV', color: '#05f5ff', readonly: false, main: false, modelLevel: 'balanced' },
  { id: 'security', name: 'security', title: 'Security Engineer', short: 'SEC', color: '#ff4545', readonly: true, main: false, modelLevel: 'strong' },
  { id: 'qa', name: 'qa', title: 'QA Engineer', short: 'QA', color: '#b6ff3b', readonly: true, main: false, modelLevel: 'strong' },
  { id: 'coordinator', name: 'coordinator', title: 'Coordinator', short: 'COO', color: '#ff5fa2', readonly: false, main: true },
];
const TITLE = Object.fromEntries(ROLES.map((r) => [r.id, r.title]));
const LOOP_S = 80;
const sim = { t: 0, i: 0, gen: 0, uid: 0, eid: 0, extra: 0, paused: false, idle: false, many: false, stale: false, bill: {}, usage: { c5: 38, cw: 61, k: 41, x: 12 } };
const OPUS = 'claude-opus-4-5', SONNET = 'claude-sonnet-4-5', HAIKU = 'claude-haiku-4-5', GPT = 'gpt-5', CODEX = 'gpt-5-codex', KSON = 'claude-sonnet-4.5', GEM = 'gemini-2.5-pro';
const MODELS = { claude: [OPUS, SONNET], cursor: [GPT, SONNET], kiro: [KSON, KSON], codex: [CODEX, CODEX], antigravity: [GEM, GEM] };
/** Strong roles run on the editor's main model, the others on its mid-tier one. */
const modelFor = (src, role) => MODELS[src][['tech-lead', 'qa', 'security', 'coordinator'].includes(role) ? 0 : 1];
const iso = (t = Date.now()) => new Date(t).toISOString();
const mAgo = (m) => Date.now() - m * 60000;
const pathOf = (pid) => `/home/dev/code/${pid}`;
/** k thousand tokens, split the way agent sessions usually are: mostly cache reads. */
const tk = (k) => ({ input: Math.round(k * 40), output: Math.round(k * 25), cacheRead: Math.round(k * 860), cacheWrite: Math.round(k * 75), turns: 1 });
const addTokens = (target, model, t) => {
  const a = (target[model] ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
  for (const k of [...TOK_KEYS, 'turns']) a[k] += t[k] ?? 0;
};
const later = (ms, fn) => {
  const gen = sim.gen;
  setTimeout(() => gen === sim.gen && (fn(), invalidate()), ms);
};
const keyOfAgent = (s, a) => (a?.card ? `${projectOfPath(s.project)?.id}/${a.card}` : null);

// ----- finished turns, as the server keeps them -----
const openTurns = new Map();
function trackTurn(e) {
  const key = `${e.source}:${e.session}`;
  if (e.kind === 'prompt') {
    openTurns.set(key, { id: `${key}:${e.at}`, key, source: e.source, project: e.project, session: e.session, prompt: e.title, startedAt: e.at, endedAt: e.at, roles: [], runs: {}, cards: [], counts: { commands: 0, edits: 0, errors: 0 }, models: {}, milestones: [{ at: e.at, kind: 'prompt', title: e.title }] });
    return;
  }
  const t = openTurns.get(key);
  if (!t) return;
  t.endedAt = Math.max(t.endedAt, e.at);
  if (e.card && !t.cards.includes(e.card)) t.cards.push(e.card);
  if (e.tokens) addTokens(t.models, e.model ?? 'unknown', e.tokens);
  if (e.kind === 'tool') t.counts.commands++;
  if (e.kind === 'file.edit') t.counts.edits++;
  if (e.kind === 'tool.error') (t.counts.commands++, t.counts.errors++, t.milestones.push({ at: e.at, kind: 'error', role: e.role ?? undefined, title: e.title }));
  if (e.kind === 'waiting') t.milestones.push({ at: e.at, kind: 'waiting', title: e.title });
  if (e.kind === 'subagent.start' && e.role) {
    if (!t.roles.includes(e.role)) t.roles.push(e.role);
    t.runs[e.role] = (t.runs[e.role] ?? 0) + 1;
    t.milestones.push({ at: e.at, kind: 'start', role: e.role, title: e.title });
  }
  if (e.kind === 'subagent.stop') {
    const v = /VERDICT:\s*(pass|fail)/i.exec(e.detail ?? '')?.[1]?.toLowerCase();
    t.milestones.push({ at: e.at, kind: 'finish', role: e.role ?? undefined, title: v ? `${e.title} · VERDICT: ${v}` : e.title, ...(v ? { verdict: v } : {}) });
  }
  if (e.kind === 'stop') t.milestones.push({ at: e.at, kind: 'stop', title: 'Turn finished' });
  if (t.milestones.length > 20) t.milestones.splice(1, t.milestones.length - 20);
  const s = state.sessions.get(key);
  if (s && !s.busy && !s.agents.length && ['stop', 'subagent.stop', 'session.end'].includes(e.kind)) {
    openTurns.delete(key);
    if (!t.roles.length) t.roles.push('coordinator');
    receive('turn', t);
  }
}
/** One crew event, as the hooks would report it. s is { source, id, project }. */
function crew(s, kind, title, extra = {}) {
  const e = { id: `demo-${++sim.eid}`, source: s.source, session: s.id, project: s.project, role: null, kind, title, ...extra, at: extra.at ?? Date.now() };
  receive('crew', e);
  trackTurn(e);
}
/** The server's side of a board change: a new board object for the project. */
function patchCard(key, fn) {
  const [pid, id] = key.split('/');
  if (!state.boards[pid]) return null;
  const board = structuredClone(state.boards[pid]);
  const c = board.cards.find((x) => x.id === id);
  if (!c) return null;
  fn(c);
  c.updatedAt = iso();
  receive('board', { project: pid, board });
  return c;
}
function createCard(pid, card) {
  const board = structuredClone(state.boards[pid] ?? { version: 1, next: 1, cards: [] });
  board.cards.push(card);
  receive('board', { project: pid, board });
}
const blankWork = () => ({ roles: [], editors: [], models: {} });
function move(key, to, by, note, opt = {}) {
  return patchCard(key, (c) => {
    if (opt.comment) c.comments.push({ id: `k${++sim.eid}`, author: by, at: iso(Date.now() - 5), text: opt.comment });
    c.history.push({ from: c.status, to, by, note, at: iso(), work: blankWork() });
    c.status = to;
    c.assignee = opt.assignee ?? COL_OWNER[to] ?? c.assignee;
    if (opt.reject) c.rejections = (c.rejections ?? 0) + 1;
  });
}
function startAgent(s, role, key, at) {
  const id = `${role}-${++sim.uid}`;
  const cid = key?.split('/')[1];
  if (!state.sessions.get(`${s.source}:${s.id}`)?.busy) crew(s, 'prompt', cid ? `Continue ${cid}` : 'Continue the work', { model: MODELS[s.source][0], at });
  crew(s, 'subagent.start', `${TITLE[role]} started${cid ? ` on ${cid}` : ''}`, { role, agent: id, card: cid ?? undefined, model: modelFor(s.source, role), at });
  if (key)
    patchCard(key, (c) => {
      const w = (c.history.at(-1).work ??= blankWork());
      if (!w.roles.includes(role)) w.roles.push(role);
      if (!w.editors.includes(s.source)) w.editors.push(s.source);
      c.session = `${s.source}:${s.id}`;
    });
  return id;
}
const stopAgent = (w, detail) => crew(w.s, 'subagent.stop', `${TITLE[w.a.role]} finished`, { role: w.a.role, agent: w.a.id, card: w.a.card, model: w.a.model, detail });
const workerOn = (key, role) => {
  for (const s of sessions()) for (const a of s.agents) if (keyOfAgent(s, a) === key && (!role || a.role === role)) return { s, a };
  return null;
};
function sessionOf(c) {
  const path = projectById(c.pid).path;
  return workerOn(c.key)?.s ?? state.sessions.get(c.session) ?? sessions().filter((s) => s.project === path && !s.ended).sort((a, b) => b.lastAt - a.lastAt)[0] ?? { source: 'claude', id: `s-${c.pid}`, project: path };
}
/** Tokens pile up per card and reach the board every few seconds, as the server does. */
function flushBill() {
  const pending = sim.bill;
  sim.bill = {};
  for (const [key, models] of Object.entries(pending))
    patchCard(key, (c) => {
      const w = (c.history.at(-1).work ??= blankWork());
      for (const [m, k] of Object.entries(models)) (addTokens((c.tokens ??= {}), m, tk(k)), addTokens((w.models ??= {}), m, tk(k)));
    });
}
/** A role finishes, the card changes column and owner, the next role starts a second later (when the card arrives). */
function handover(key, role, to, note, next, opt = {}) {
  const c = cardByKey(key);
  if (!c) return false;
  const w = workerOn(key, role);
  const s = w?.s ?? sessionOf(c);
  if (w) stopAgent(w, opt.detail ?? note);
  flushBill();
  move(key, to, role, note, opt);
  if (next) later(1000, () => startAgent(s, next, key));
  return true;
}
const findCard = (pred) => {
  const active = activeCardKeys();
  const list = cards(false).filter(pred);
  return list.find((c) => active.has(c.key)) ?? list[0] ?? null;
};

// What each role "does" while it works: [event kind, title]. f is the file the card is about.
const FILES = { 'C-012': 'orders/list', 'C-014': 'auth/limiter', 'C-031': 'ui/dash-cooldown', 'C-007': 'sync/conflict-dialog', 'C-055': 'billing/refund', 'C-071': 'eslint.config', 'C-029': 'game/spawn-waves', 'C-051': 'billing/proration' };
const POOL = {
  dev: (f, b) => [['tool', `Read src/${f}.ts`], ['file.edit', `Edit src/${f}.ts`], ['tool', `Run npm test -- ${b}`], ['file.edit', `Edit test/${b}.test.ts`], ['tool', `Grep "${b}" in src/`], ['tool', 'Run npm run typecheck'], ['file.edit', `Edit src/${f}.ts`]],
  qa: (f, b) => [['tool', 'Run npm test'], ['tool', 'Read the acceptance criteria'], ['tool', `Run npx playwright test ${b}.spec.ts`], ['tool', `Try ${b} in the app like a user`], ['tool', `Read src/${f}.ts`]],
  'tech-lead': (f, b) => [['tool', `Read src/${f}.ts`], ['tool', `Grep "${b}" in src/`], ['tool', 'Read docs/architecture.md'], ['tool', 'Run git log --oneline -15'], ['tool', 'board_comment (plan)']],
  po: () => [['tool', 'Read README.md'], ['tool', 'board_list'], ['tool', 'board_update (description)'], ['tool', 'board_update (acceptance criteria)']],
  security: (f) => [['tool', 'Run npm audit --omit=dev'], ['tool', `Read src/${f}.ts`], ['tool', 'Grep "secret|token|password" in src/'], ['tool', 'Run semgrep --config auto src/'], ['tool', 'board_comment (findings)']],
  coordinator: (f) => [['file.edit', `Edit ${f}.js`], ['tool', 'Run npm run lint'], ['tool', `Read ${f}.js`], ['file.edit', 'Edit src/utils/format.ts'], ['tool', 'board_update']],
};
/** One tool call by one agent of a busy session (or by the main agent when no role is active). */
function ambient(s, at) {
  if (!s) return;
  const a = s.agents[Math.floor(Math.random() * s.agents.length)] ?? null;
  const role = a?.role ?? 'coordinator';
  const pid = projectOfPath(s.project)?.id;
  const key = a ? keyOfAgent(s, a) : ((c) => (c ? `${pid}/${c.id}` : null))((state.boards[pid]?.cards ?? []).find((c) => c.session === s.key && openCard(c)));
  const f = FILES[key?.split('/')[1]] ?? 'app/feature';
  const pool = POOL[role](f, f.split('/').pop());
  const [kind, title] = Math.random() < 0.03 ? ['tool.error', 'Run npm test · 1 failing test'] : pool[Math.floor(Math.random() * pool.length)];
  const k = 2 + Math.random() * 6;
  const model = a?.model ?? s.model ?? MODELS[s.source][0];
  crew(s, kind, title, { role: a ? role : null, agent: a?.id, model, tokens: tk(k), at });
  if (key && !state.booting) (sim.bill[key] ??= {}), (sim.bill[key][model] = (sim.bill[key][model] ?? 0) + k);
}

// ----- seed -----
/** A card from its steps: [to, by, minutes ago, note, roles that worked there, editor, { model: k tokens }]. */
function mkCard(id, title, steps, x = {}) {
  const history = steps.map(([to, by, m, note, roles, src, models], i) => ({
    from: i ? steps[i - 1][0] : null, to, by, note, at: iso(mAgo(m)),
    work: { roles: roles ? [].concat(roles) : [], editors: src ? [src] : [], models: Object.fromEntries(Object.entries(models ?? {}).map(([k, v]) => [k, tk(v)])) },
  }));
  const tokens = {};
  for (const h of history) for (const [m, t] of Object.entries(h.work.models)) addTokens(tokens, m, t);
  const status = steps.at(-1)[0];
  return {
    id, title, status, history, tokens, stages: {},
    description: x.desc ?? '', acceptance: x.acc ?? [], rejections: x.rejections ?? 0, session: x.session ?? null,
    assignee: x.assignee ?? COL_OWNER[status] ?? (status === 'done' ? 'qa' : null),
    comments: (x.comments ?? []).map(([author, m, text], i) => ({ id: `${id}-${i}`, author, at: iso(mAgo(m)), text })),
    createdAt: history[0].at, updatedAt: history.at(-1).at,
  };
}
/** A card from before 0.11: history without `work`, per-column totals in `stages`. */
function oldCard(card) {
  const stages = {};
  for (const h of card.history) {
    const st = (stages[h.to] ??= { models: {}, roles: [] });
    for (const r of h.work.roles) if (!st.roles.includes(r)) st.roles.push(r);
    for (const [m, t] of Object.entries(h.work.models)) addTokens(st.models, m, t);
    delete h.work;
  }
  delete stages.done;
  return { ...card, stages };
}
const PROJECTS = ['hero-rush', 'shop-api', 'notes-app', 'pixel-quest', 'nlm-pro-frontend', 'prisma', 'the-rage', 'billing-core'];
const seedProjects = () => [
  ...PROJECTS.map((id) => ({ id, name: id, path: pathOf(id) })),
  { id: 'dotfiles', name: 'dotfiles', path: pathOf('dotfiles'), watched: true },
  { id: 'old-landing', name: 'old-landing', path: pathOf('old-landing'), archived: true },
  { id: 'legacy-cms', name: 'legacy-cms', path: pathOf('legacy-cms'), archived: true },
];
const seedBoards = () => ({
  'shop-api': [
    mkCard('C-009', 'Fix duplicate order confirmation emails', [
      ['backlog', 'po', 320, 'Created from the support report', 'po', 'claude', { [SONNET]: 38 }],
      ['todo', 'po', 305, 'Criteria agreed, ready to plan', 'tech-lead', 'claude', { [OPUS]: 96 }],
      ['doing', 'tech-lead', 281, 'Plan: make the mailer job idempotent with an order-scoped key', 'dev', 'claude', { [SONNET]: 412, [HAIKU]: 31 }],
      ['qa', 'dev', 232, 'Checks pass: 148 tests', 'qa', 'claude', { [OPUS]: 187 }],
      ['doing', 'qa', 214, 'VERDICT: fail · the retry path still sends two emails', 'dev', 'claude', { [SONNET]: 236 }],
      ['qa', 'dev', 183, 'Fixed the retry path, added a regression test', 'qa', 'claude', { [OPUS]: 141 }],
      ['done', 'qa', 167, 'VERDICT: pass · all 4 criteria verified'],
    ], {
      rejections: 1,
      desc: 'Some customers receive the order confirmation email twice. It happens when the payment provider retries its webhook, which is common for cards that need 3-D Secure. The order itself is created only once.',
      acc: ['A paid order sends exactly one confirmation email', 'A webhook retry does not send a second email', 'The email is still sent when the first attempt fails', 'Existing mailer tests keep passing'],
      comments: [
        ['po', 318, 'Support has 14 reports this week. All of them are orders paid with a card that needed 3-D Secure.'],
        ['tech-lead', 283, 'Plan:\n1. Add an idempotency key (order id + template) to the mailer job.\n2. Check it inside the transaction that marks the order paid.\n3. Leave the webhook handler as it is.\nRisk: the retry worker bypasses the queue.'],
        ['dev', 233, 'Changed src/mail/jobs.ts and src/orders/paid.ts. Added test/mail/idempotency.test.ts.\nnpm test: 148 passed.'],
        ['qa', 215, 'Findings:\n1. Criterion 2 fails. Forcing a webhook retry (stripe trigger payment_intent.succeeded, twice) still delivers two emails: the retry worker calls sendNow() and skips the idempotency check.\n2. Criteria 1, 3 and 4 pass.\nVERDICT: fail'],
        ['dev', 184, 'Moved the idempotency check into sendNow() so both paths share it. New regression test: the retry worker sends once.\nnpm test: 151 passed.'],
        ['qa', 168, 'Verified all 4 criteria, including the forced webhook retry (one email). No regressions in the order flow.\nVERDICT: pass'],
      ],
    }),
    oldCard(mkCard('C-011', 'Rotate the JWT signing key without logging users out', [
      ['todo', 'coordinator', 1490, 'Created from your request', 'tech-lead', 'claude', { [OPUS]: 122 }],
      ['doing', 'tech-lead', 1466, 'Plan: key ring with a kid header, old key valid for 24 h', 'dev', 'claude', { [SONNET]: 388 }],
      ['review', 'dev', 1411, 'Ready for the security review', 'security', 'claude', { [OPUS]: 164 }],
      ['doing', 'security', 1395, 'VERDICT: fail · 1 high finding', 'dev', 'claude', { [SONNET]: 142 }],
      ['review', 'dev', 1370, 'Fixed the finding', 'security', 'claude', { [OPUS]: 88 }],
      ['qa', 'security', 1358, 'VERDICT: pass · no open findings', 'qa', 'claude', { [OPUS]: 117 }],
      ['done', 'qa', 1340, 'VERDICT: pass'],
    ], {
      rejections: 1,
      desc: 'The signing key has never been rotated. Add rotation so tokens signed with the previous key keep working for a day, then stop. (A card from before 0.11: its stages show column totals.)',
      acc: ['New tokens are signed with the new key', 'Tokens signed with the previous key work for 24 hours', 'After 24 hours the previous key is rejected', 'Rotation needs no deploy'],
      comments: [
        ['security', 1396, 'Findings:\nHIGH · src/auth/keys.ts:41 · the previous key is accepted with no expiry, so a leaked old key stays valid forever. Fix: store rotatedAt and reject the old kid after 24 h.\nLOW · the key id is logged at info level.\nVERDICT: fail'],
        ['dev', 1371, 'Stored rotatedAt next to each key and rejected the old kid after 24 h. Key id logging moved to debug.'],
        ['security', 1359, 'Both findings fixed and re-tested with an expired kid.\nVERDICT: pass'],
        ['qa', 1341, 'All 4 criteria verified.\nVERDICT: pass'],
      ],
    })),
    mkCard('C-012', 'Paginate the orders endpoint', [
      ['backlog', 'po', 95, 'Created from your request', 'po', 'claude', { [SONNET]: 22 }],
      ['todo', 'po', 88, 'Criteria written, ready to plan', 'tech-lead', 'claude', { [OPUS]: 74 }],
      ['doing', 'tech-lead', 9, 'Plan: cursor pagination on (created_at, id)', 'dev', 'claude', { [SONNET]: 118 }],
    ], {
      session: 'claude:s-shop',
      desc: 'GET /orders returns every order of the account. Large accounts time out. Add cursor pagination and keep the default page small.',
      acc: ['GET /orders returns 50 orders by default', 'A next cursor is returned while more orders exist', 'limit accepts 1 to 200', 'The old response shape still works without a cursor'],
      comments: [['po', 90, 'The mobile app reads the first page only, so the default must stay compatible.'], ['tech-lead', 10, 'Plan: keyset pagination on (created_at, id) with an opaque cursor. No offset. Add an index.']],
    }),
    mkCard('C-014', 'Rate-limit the login route', [
      ['todo', 'coordinator', 40, 'Created from your request', 'tech-lead', 'claude', { [OPUS]: 51 }],
      ['doing', 'tech-lead', 9, 'Plan: sliding window per IP and per account', 'dev', 'claude', { [SONNET]: 96 }],
    ], { session: 'claude:s-shop', desc: 'Login has no limit on attempts. Add one per IP and per account.', acc: ['10 failed attempts per account in 15 minutes lock it for 15 minutes', '100 attempts per IP in 15 minutes return 429', 'A successful login clears the account counter'], comments: [['tech-lead', 10, 'Plan: sliding window in Redis, two keys (ip, account). Touches auth: Security reviews it before QA.']] }),
    mkCard('C-015', 'Export orders as CSV', [['backlog', 'po', 130, 'Created, criteria pending', 'po', 'claude', { [SONNET]: 12 }]], { desc: 'Accounting asks for a monthly CSV of orders.' }),
  ],
  'hero-rush': [
    mkCard('C-027', 'Save game slot selection', [['todo', 'coordinator', 2900, 'Created from your request'], ['doing', 'coordinator', 2880, 'Developer started', 'dev', 'cursor', { [GPT]: 310 }], ['qa', 'dev', 2830, 'Checks pass', 'qa', 'cursor', { [SONNET]: 120 }], ['done', 'qa', 2815, 'VERDICT: pass']], { acc: ['Three slots are shown', 'An empty slot starts a new game', 'A used slot asks before overwriting'], comments: [['qa', 2816, 'All criteria verified on desktop and gamepad.\nVERDICT: pass']] }),
    mkCard('C-029', 'Enemy spawn waves by difficulty', [['backlog', 'po', 410, 'Created from your idea', 'po', 'cursor', { [SONNET]: 20 }], ['todo', 'po', 395, 'Ready to plan', 'tech-lead', 'cursor', { [GPT]: 66 }], ['doing', 'tech-lead', 371, 'Plan: wave tables in data files', 'dev', 'cursor', { [SONNET]: 290 }], ['qa', 'dev', 14, 'Checks pass, ready for QA']], { acc: ['Easy, normal and hard have their own wave table', 'Wave size never exceeds the enemy cap', 'Tables load from data files'], comments: [['dev', 15, 'Wave tables live in data/waves/*.json. Added a cap test.']] }),
    mkCard('C-030', 'Online leaderboard screen', [['backlog', 'po', 1500, 'Created from your idea', 'po', 'cursor', { [SONNET]: 16 }], ['todo', 'po', 1480, 'Ready to plan'], ['doing', 'tech-lead', 1450, 'Plan ready', 'dev', 'cursor', { [GPT]: 85 }], ['cancelled', 'coordinator', 1438, 'Cancelled: you asked to drop it']], { desc: 'A screen with the top 100 scores.', comments: [['coordinator', 1438, 'Dropped at your request: the backend for scores is not planned yet.']] }),
    mkCard('C-031', 'Dash ability cooldown indicator', [['todo', 'coordinator', 52, 'Created from your request'], ['doing', 'coordinator', 4, 'Developer started', 'dev', 'cursor', { [SONNET]: 64 }]], { session: 'cursor:s-hero', desc: 'Players cannot tell when the dash is ready again. Show the cooldown on the ability icon.', acc: ['The icon fills clockwise during the cooldown', 'The icon flashes once when the dash is ready', 'It works with keyboard and gamepad prompts'] }),
    mkCard('C-032', 'Controller rumble on hit', [['backlog', 'po', 75, 'Created from your idea', 'po', 'cursor', { [SONNET]: 14 }], ['todo', 'po', 61, 'Ready to plan']], { acc: ['A hit rumbles for 120 ms', 'Rumble can be turned off in settings'] }),
  ],
  'notes-app': [
    mkCard('C-005', 'Search notes by tag', [['todo', 'coordinator', 1600, 'Created from your request'], ['doing', 'coordinator', 1570, 'Developer started', 'dev', 'kiro', { [KSON]: 260 }], ['qa', 'dev', 1525, 'Checks pass', 'qa', 'kiro', { [KSON]: 98 }], ['done', 'qa', 1512, 'VERDICT: pass']], { acc: ['Typing #tag filters the list', 'Several tags narrow the result'], comments: [['qa', 1513, 'Verified on desktop and at 375 px.\nVERDICT: pass']] }),
    mkCard('C-006', 'Markdown preview toggle', [['todo', 'coordinator', 200, 'Created from your request'], ['doing', 'coordinator', 188, 'Developer started', 'dev', 'kiro', { [KSON]: 205 }], ['review', 'dev', 22, 'Ready for review']], { acc: ['A toggle switches between edit and preview', 'The choice is remembered per note'], comments: [['dev', 23, 'Preview renders with the existing sanitizer. Tests added.']] }),
    mkCard('C-007', 'Offline sync conflict dialog', [['todo', 'coordinator', 47, 'Created from your request'], ['doing', 'coordinator', 6, 'Developer started', 'dev', 'kiro', { [KSON]: 71 }]], { session: 'kiro:s-notes', desc: 'When a note changed on two devices, ask which version to keep instead of overwriting silently.', acc: ['Both versions are shown side by side', 'The user can keep one or merge', 'Nothing is lost when the dialog is closed'] }),
  ],
  'pixel-quest': [
    mkCard('C-043', 'Inventory drag and drop', [['todo', 'coordinator', 240, 'Created from your request'], ['doing', 'coordinator', 180, 'Developer started', 'dev', 'antigravity', { [GEM]: 340 }], ['qa', 'dev', 169, 'Checks pass', 'qa', 'antigravity', { [GEM]: 90 }], ['done', 'qa', 160, 'VERDICT: pass']], { acc: ['Items can be dragged between slots', 'Dropping on a full slot swaps the items'], comments: [['qa', 161, 'Both criteria verified with mouse and touch.\nVERDICT: pass']] }),
    mkCard('C-044', 'Tile map chunk loader', [['backlog', 'po', 260, 'Created from your idea', 'po', 'antigravity', { [GEM]: 18 }], ['todo', 'po', 240, 'Ready to plan']], { acc: ['Chunks load around the camera', 'No frame takes longer than 16 ms while loading'] }),
  ],
  'nlm-pro-frontend': [
    mkCard('C-060', 'Sidebar collapse state', [['todo', 'coordinator', 262, 'Created from your request'], ['doing', 'coordinator', 261, 'Developer started', 'dev', 'cursor', { [GPT]: 150 }], ['done', 'coordinator', 240, 'Handed over without QA']], { assignee: 'dev' }),
    mkCard('C-061', 'Billing page skeleton', [['backlog', 'po', 205, 'Created, criteria pending', 'po', 'cursor', { [SONNET]: 15 }]]),
  ],
  prisma: [mkCard('C-071', 'Bump the lint config and fix the new warnings', [['doing', 'coordinator', 3, 'The Coordinator works on it', 'coordinator', 'claude', { [OPUS]: 44 }]], { assignee: 'coordinator', session: 'claude:s-prisma' })],
  'the-rage': [mkCard('C-081', 'Boss intro cutscene skip', [['backlog', 'po', 330, 'Created from your idea', 'po', 'claude', { [SONNET]: 11 }]])],
  'billing-core': [
    mkCard('C-051', 'Proration on plan change', [['todo', 'coordinator', 520, 'Created from your request', 'tech-lead', 'codex', { [CODEX]: 80 }], ['doing', 'tech-lead', 500, 'Plan: prorate by the second, round once', 'dev', 'codex', { [CODEX]: 420 }], ['qa', 'dev', 66, 'Checks pass, ready for QA']], { acc: ['An upgrade charges the difference for the rest of the period', 'A downgrade credits the next invoice', 'Amounts are rounded once, at the end'], comments: [['tech-lead', 501, 'Plan: integer cents everywhere, one rounding step in the invoice builder.'], ['dev', 67, 'Implemented with integer cents. 64 tests pass.']] }),
    mkCard('C-052', 'Invoice PDF rounding error', [['todo', 'coordinator', 150, 'Created from your request'], ['doing', 'coordinator', 148, 'Developer started', 'dev', 'codex', { [CODEX]: 180 }], ['review', 'dev', 72, 'Ready for review', 'tech-lead', 'codex', { [CODEX]: 64 }]], { acc: ['Line totals and the invoice total agree to the cent'], comments: [['tech-lead', 64, 'Review: approve with one note. The PDF template still formats with floats in the footer.']] }),
  ],
});
const SESS = Object.fromEntries(
  [['shop', 'claude', 'shop-api'], ['hero', 'cursor', 'hero-rush'], ['notes', 'kiro', 'notes-app'], ['bill', 'codex', 'billing-core'], ['pixel', 'antigravity', 'pixel-quest'], ['prisma', 'claude', 'prisma'], ['rage', 'claude', 'the-rage'], ['nlm', 'cursor', 'nlm-pro-frontend'], ['dot', 'kiro', 'dotfiles'], ['old1', 'claude', 'old-landing'], ['old2', 'cursor', 'legacy-cms']].map(([k, source, pid]) => [k, { source, id: `s-${k}`, project: pathOf(pid), key: `${source}:s-${k}` }]),
);
function limitsData() {
  const u = sim.usage;
  const H = 3600 * 1000;
  return {
    claude: { model: OPUS, source: 'statusline', updatedAt: sim.stale ? mAgo(52) : Date.now() - 40 * 1000, meters: [{ label: '5-hour window', percent: u.c5, resetsAt: Date.now() + 2.4 * H }, { label: 'Week', percent: u.cw, resetsAt: Date.now() + 3.2 * 24 * H }] },
    cursor: { meters: [], note: 'Grok Build shares no plan data with its hooks, so only its models and sessions are shown.' },
    kiro: { model: KSON, updatedAt: Date.now() - 3 * 60 * 1000, meters: [{ label: 'Credits', percent: u.k, used: u.k * 10, limit: 1000, unit: 'credits', resetsAt: Date.now() + 12 * 24 * H }] },
    codex: { model: CODEX, source: 'rollout', updatedAt: mAgo(47), meters: [{ label: '30 days', percent: u.x, resetsAt: Date.now() + 11 * 24 * H }] },
    antigravity: { meters: [], note: 'Antigravity shares no plan data, so only its models and sessions are shown.' },
  };
}
/** Everything as it is when the page opens: history first, then the turns still in progress. */
function seed() {
  state.booting = true;
  state.sessions.clear();
  openTurns.clear();
  Object.assign(state, { events: [], milestones: [], boards: {}, turns: [], seq: 0, roles: {}, defaultRoles: ROLES, rolesRev: (state.rolesRev ?? 0) + 1 });
  Object.assign(ui, { moved: {}, recv: {} });
  resetFloor();
  Object.assign(sim, { t: 0, i: 0, bill: {}, extra: 0, paused: false, idle: false, many: false, stale: false, usage: { c5: 38, cw: 61, k: 41, x: 12 } });
  receive('projects', seedProjects());
  for (const [pid, list] of Object.entries(seedBoards())) receive('board', { project: pid, board: { version: 1, next: 1, cards: list } });
  receive('limits', limitsData());
  const S = SESS;
  const at = (m) => ({ at: mAgo(m) });
  /** A finished turn in the past: prompt, some tool calls, the roles that ran, stop. */
  const pastTurn = (s, m0, m1, prompt, roles = []) => {
    crew(s, 'prompt', prompt, { model: MODELS[s.source][0], ...at(m0) });
    const span = (m0 - m1) / (roles.length + 1);
    roles.forEach(([role, key, detail], i) => {
      const t0 = m0 - span * i - 0.2;
      const cid = key.split('/')[1];
      const agent = `seed-${++sim.uid}`;
      crew(s, 'subagent.start', `${TITLE[role]} started`, { role, agent, card: cid, model: modelFor(s.source, role), ...at(t0) });
      for (let n = 0; n < 6; n++) ambient(state.sessions.get(s.key), mAgo(t0 - (span * (n + 1)) / 8));
      crew(s, 'subagent.stop', `${TITLE[role]} finished`, { role, agent, card: cid, model: modelFor(s.source, role), detail, ...at(t0 - span + 0.1) });
    });
    if (!roles.length) for (let n = 0; n < 5; n++) ambient(state.sessions.get(s.key), mAgo(m0 - ((m0 - m1) * (n + 1)) / 7));
    crew(s, 'stop', 'Turn finished', at(m1));
  };
  pastTurn(S.old2, 13000, 12990, 'Move the CMS templates to the new layout');
  pastTurn(S.old1, 8700, 8690, 'Update the hero copy on the landing page');
  pastTurn(S.dot, 480, 472, 'Clean up the zsh aliases');
  pastTurn(S.shop, 325, 166, 'Customers get two confirmation emails for one order. Fix it.', [['po', 'shop-api/C-009', 'Card ready'], ['tech-lead', 'shop-api/C-009', 'Plan written'], ['dev', 'shop-api/C-009', 'Implementation done'], ['qa', 'shop-api/C-009', 'VERDICT: fail'], ['dev', 'shop-api/C-009', 'Retry path fixed'], ['qa', 'shop-api/C-009', 'VERDICT: pass']]);
  pastTurn(S.rage, 300, 291, 'Why does the boss intro stutter on its first frame?');
  pastTurn(S.nlm, 262, 240, 'Persist the sidebar collapse state', [['dev', 'nlm-pro-frontend/C-060', 'Done, tests pass']]);
  pastTurn(S.pixel, 181, 159, 'Add drag and drop to the inventory grid', [['dev', 'pixel-quest/C-043', 'Implementation done'], ['qa', 'pixel-quest/C-043', 'VERDICT: pass']]);
  pastTurn(S.bill, 149, 63, 'Fix the rounding error in the invoice PDF', [['dev', 'billing-core/C-052', 'Implementation done'], ['tech-lead', 'billing-core/C-052', 'Review: approve with one note']]);
  // Turns in progress: four developers in three projects, and the Coordinator on its own in a fourth.
  const liveTurn = (s, m0, prompt, keys, n) => {
    crew(s, 'prompt', prompt, { model: MODELS[s.source][0], ...at(m0) });
    for (const key of keys) startAgent(s, 'dev', key, mAgo(m0 - 0.3));
    for (let i = 0; i < n; i++) ambient(state.sessions.get(s.key), mAgo(m0 - 0.5 - ((m0 - 0.6) * i) / n));
  };
  liveTurn(S.shop, 9, 'Implement C-012 and C-014 in parallel', ['shop-api/C-012', 'shop-api/C-014'], 26);
  liveTurn(S.notes, 6, 'Build the conflict dialog for offline sync (C-007)', ['notes-app/C-007'], 15);
  liveTurn(S.hero, 4, 'Add the dash cooldown indicator (C-031)', ['hero-rush/C-031'], 11);
  liveTurn(S.prisma, 3, 'Bump the lint config and fix the new warnings', [], 9);
  boardMilestones();
  state.events.sort((a, b) => a.at - b.at);
  state.booting = false;
  ui.seatSnap = true;
}

// ----- scripted scenario: one loop of LOOP_S seconds. Every step goes through the same stream. -----
const SCRIPT = [
  [5, () => demo.devToQa('hero-rush/C-031')],
  [12, () => {
    crew(SESS.bill, 'prompt', 'Customers on annual plans get a wrong refund when they downgrade. What should we build?', { model: CODEX });
    createCard('billing-core', mkCard('C-055', 'Correct the refund when an annual plan is downgraded', [['backlog', 'po', 0, 'Created from your request']], { session: SESS.bill.key, desc: 'Downgrading an annual plan refunds a full month instead of the unused days.', acc: ['The refund equals the unused days of the old plan', 'The refund is computed in cents and rounded once', 'The invoice shows the refund as its own line'] }));
    startAgent(SESS.bill, 'po', 'billing-core/C-055');
  }],
  [19, () => handover('billing-core/C-055', 'po', 'todo', 'Criteria written, ready to plan', 'tech-lead')],
  [26, () => demo.qaRejects('hero-rush/C-031')],
  [33, () => handover('billing-core/C-055', 'tech-lead', 'doing', 'Plan: compute the refund from the unused days, in cents', 'dev', { comment: 'Plan:\n1. Compute unused days from the period end.\n2. Refund in integer cents, one rounding step.\n3. Add the refund as an invoice line.' })],
  [39, () => demo.waiting(true)],
  [45, () => demo.waiting(false)],
  [48, () => demo.security('shop-api/C-014')],
  [56, () => demo.security('shop-api/C-014')],
  [61, () => demo.devToQa('hero-rush/C-031')],
  [69, () => demo.qaPasses('hero-rush/C-031')],
  [73, () => {
    if (!state.sessions.get(SESS.prisma.key)?.busy) return;
    crew(SESS.prisma, 'stop', 'Turn finished');
    move('prisma/C-071', 'done', 'coordinator', 'Handed over without QA', { assignee: 'coordinator' });
  }],
  [76, () => ((sim.usage.c5 += 2), (sim.usage.k += 1), receive('limits', limitsData()))],
];
function tick() {
  if (sim.paused) return;
  sim.t += 250;
  while (sim.i < SCRIPT.length && SCRIPT[sim.i][0] * 1000 <= sim.t) SCRIPT[sim.i++][1]();
  if (sim.t % 1000 === 0) for (const s of sessions()) if (isBusy(s) && !isWaiting(s) && Math.random() < 0.75) ambient(s);
  if (sim.t % 5000 === 0) flushBill();
  if (sim.t >= LOOP_S * 1000) restart();
}
function restart(quiet) {
  sim.gen++;
  seed();
  if (ui.actPaused) pauseActivity(); // the old snapshot points at events that are gone
  if (!quiet) toast('Scenario restarted');
  invalidate();
}
const EXTRA_TITLES = ['Add an index for order lookups', 'Cache the product list', 'Validate webhook signatures', 'Retry failed refunds', 'Trim the order payload', 'Log slow queries'];
/** Buttons of the demo panel. The scenario uses the same actions. */
const demo = {
  play() {
    if (sim.paused && sim.idle) return restart(true);
    sim.paused = !sim.paused;
  },
  restart: () => restart(true),
  devToQa(key) {
    const c = key ? cardByKey(key) : findCard((x) => x.status === 'doing' && x.assignee === 'dev');
    if (!c || c.status !== 'doing') return key ? null : toast('No card in doing with a developer');
    handover(c.key, 'dev', 'qa', 'Checks pass, ready for QA', 'qa', { detail: 'Implementation done. npm test passes.' });
  },
  qaRejects(key) {
    const c = key ? cardByKey(key) : findCard((x) => x.status === 'qa');
    if (!c || c.status !== 'qa') return key ? null : toast('No card in qa');
    handover(c.key, 'qa', 'doing', 'VERDICT: fail · 1 criterion not met', 'dev', { reject: true, detail: 'VERDICT: fail', comment: 'Findings:\n1. One acceptance criterion is not met: the behaviour differs with a gamepad.\n2. The other criteria pass.\nVERDICT: fail' });
  },
  qaPasses(key) {
    const c = cardByKey(key);
    if (!c || c.status !== 'qa') return;
    const s = sessionOf(c);
    handover(c.key, 'qa', 'done', 'VERDICT: pass · every criterion verified', null, { assignee: 'qa', detail: 'VERDICT: pass', comment: 'Every acceptance criterion verified. No regressions.\nVERDICT: pass' });
    later(900, () => state.sessions.get(`${s.source}:${s.id}`)?.agents.length === 0 && crew(s, 'stop', 'Turn finished'));
  },
  /** First press: a developer hands a card to Security. With a review in progress: Security sends it back. */
  security(key) {
    const inReview = findCard((x) => x.status === 'review' && x.assignee === 'security' && (!key || x.key === key));
    if (inReview) return handover(inReview.key, 'security', 'doing', 'VERDICT: fail · 1 high finding', 'dev', { reject: true, detail: 'VERDICT: fail', comment: 'Findings:\nHIGH · the limiter trusts X-Forwarded-For from any client, so the per-IP limit can be bypassed. Fix: read the address from the trusted proxy only.\nVERDICT: fail' });
    const c = key ? cardByKey(key) : findCard((x) => x.status === 'doing' && x.assignee === 'dev');
    if (!c || c.status !== 'doing') return key ? null : toast('No card in doing with a developer');
    handover(c.key, 'dev', 'review', 'Ready for the security review', 'security', { assignee: 'security', detail: 'Implementation done. Touches auth: Security reviews it.' });
  },
  plusDev() {
    const n = ++sim.extra;
    const id = `C-${String(15 + n).padStart(3, '0')}`;
    const s = state.sessions.get(SESS.shop.key) ?? SESS.shop;
    createCard('shop-api', mkCard(id, EXTRA_TITLES[(n - 1) % EXTRA_TITLES.length], [['doing', 'coordinator', 0, 'Created from your request, developer started']], { session: SESS.shop.key }));
    startAgent(s, 'dev', `shop-api/${id}`);
  },
  waiting(on) {
    const w = waitingSessions()[0];
    if (w) return on === true ? null : crew(w, 'tool', 'Approved: npm run db:migrate', { role: w.agents[0]?.role ?? null, agent: w.agents[0]?.id });
    if (on === false) return;
    const s = state.sessions.get(SESS.notes.key);
    const target = s && isBusy(s) ? s : sessions().find((x) => isBusy(x));
    if (!target) return toast('No turn in progress to wait on');
    crew(target, 'waiting', 'Waiting for approval: run `npm run db:migrate`');
  },
  /** Ten projects with a turn in progress. */
  many() {
    if (sim.many) return restart(true);
    sim.many = true;
    const more = ['mobile-shell', 'docs-site'];
    const base = state.projects.filter((p) => !more.includes(p.id));
    receive('projects', [...base.filter((p) => !p.watched && !p.archived), ...more.map((id) => ({ id, name: id, path: pathOf(id) })), ...base.filter((p) => p.watched || p.archived)]);
    more.forEach((id, i) => createCard(id, mkCard('C-001', i ? 'Write the getting started guide' : 'Tab bar with safe area insets', [['doing', 'coordinator', 0, 'Created from your request']])));
    state.projects
      .filter((p) => !p.watched && !p.archived && !running(p.path))
      .forEach((p, i) => {
        const c = cards(false).find((x) => x.pid === p.id && openCard(x));
        const s = sessions().find((x) => x.project === p.path && !x.ended) ?? { source: SRC_ORDER[i % SRC_ORDER.length], id: `s-${p.id}`, project: p.path };
        crew(s, 'prompt', c ? `Work on ${c.id}: ${c.title}` : 'Tidy up the project', { model: MODELS[s.source][0] });
        if (c) startAgent(s, c.status === 'qa' ? 'qa' : c.status === 'doing' ? 'dev' : (COL_OWNER[c.status] ?? 'dev'), c.key);
      });
  },
  allIdle() {
    sim.gen++;
    sim.paused = sim.idle = true;
    ui.seatSnap = true; // the idle desks are simply empty
    for (const s of sessions()) if (isBusy(s) || isWaiting(s)) crew(s, 'stop', 'Turn finished');
    for (const s of sessions()) if (s.doneAt) s.doneAt -= DONE_GRACE_MS; // skip the Live grace so the quiet state shows at once
  },
  finishAll() {
    const list = sessions().filter((s) => isBusy(s) || isWaiting(s));
    if (!list.length) return toast('No turn in progress');
    for (const s of list) crew(s, 'stop', 'Turn finished');
  },
  stale() {
    sim.stale = !sim.stale;
    receive('limits', limitsData());
  },
  hot() {
    sim.usage.cw = sim.usage.cw < 70 ? 78 : sim.usage.cw < 90 ? 93 : 61;
    receive('limits', limitsData());
  },
  motion() {
    ui.motion = !ui.motion;
  },
};

/** Archive, restore and remove on the fake data: what the server does, without calling it. */
export function projectAction(act, pid) {
  const p = projectById(pid);
  if (act === 'cancel') ui.rowConfirm = null;
  else if (act === 'remove') ui.rowConfirm = pid;
  else if (p && act === 'remove-yes') {
    for (const [k, s] of state.sessions) if (s.project === p.path) state.sessions.delete(k);
    state.events = state.events.filter((e) => e.project !== p.path);
    state.milestones = state.milestones.filter((e) => e.project !== p.path);
    state.turns = state.turns.filter((t) => t.project !== p.path);
    receive('projects', state.projects.filter((x) => x.id !== pid));
    toast(`${p.name} removed from the dashboard`);
    ui.rowMenu = ui.rowConfirm = null;
  } else if (p) {
    receive('projects', state.projects.map((x) => (x.id === pid ? { ...x, archived: act === 'archive' } : x)));
    if (act === 'archive' && ui.current === pid) ui.current = null;
    toast(act === 'archive' ? `${p.name} archived` : `${p.name} is back`);
    ui.rowMenu = null;
  }
  renderAll();
}

// ----- demo controls -----
const CHIP_LEVELS = ['L0 · All + name + role marks', 'L1 · All + name', 'L2 · All + initials', 'L3 · All + "N active"', 'L3 tight · All + dots + N', 'L3 tightest · All + N'];
const USAGE_LEVELS = ['U0 · every name + ring + percent', 'U1 · names only in use now or ≥ 70%', 'U2 · dots + rings', 'U3 · one "Usage" button'];
function renderDemo() {
  const el = $('#demo');
  el.hidden = false;
  el.classList.toggle('open', ui.demoOpen);
  if (!ui.demoOpen) return void setHtml(el, `<button type="button" class="demo__open" data-demo-toggle data-k="demo-toggle" title="Demo only: drive the fake data">Demo controls</button>`);
  const b = (id, label, on = false, title = '') => `<button type="button" class="btn btn--sm ${on ? 'on' : ''}" data-demo="${id}" data-k="demo-${id}" ${title ? `title="${esc(title)}"` : ''} ${on ? 'aria-pressed="true"' : ''}>${label}</button>`;
  setHtml(
    el,
    `<header><b>Demo controls</b><span>demo data only</span><button type="button" class="iconbtn" data-demo-toggle data-k="demo-toggle" aria-label="Collapse the demo controls"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></header>
    <div class="demo__grid">
      ${b('play', sim.paused ? 'Play' : 'Pause', sim.paused, 'Pause or resume the scripted scenario')}${b('restart', 'Restart')}
      ${b('devToQa', 'Handoff dev → qa')}${b('qaRejects', 'QA rejects (qa → dev)')}
      ${b('security', 'Security review', false, 'Developer hands a card to Security. Press again: Security finds problems and sends it back.')}${b('plusDev', '+1 parallel dev')}
      ${b('waiting', 'Waiting for approval', waitingSessions().length > 0)}${b('many', 'Many active projects', sim.many, 'Ten projects with a turn in progress, to see the chips compact')}
      ${b('allIdle', 'All idle', false, 'Stop every turn and pause the scenario: Live shows its empty state')}${b('finishAll', 'Finish all turns', false, 'Every turn in progress ends now: its row stays in Live for 25 s, dimmed, then only History has it')}
      ${b('stale', 'Stale usage', sim.stale)}${b('hot', `Usage ${Math.round(sim.usage.cw)}%`, sim.usage.cw >= 70, 'Cycle the Claude Code week limit: 61, 78, 93')}
      ${b('motion', `Motion ${ui.motion ? 'on' : 'off'}`, !ui.motion)}
    </div>
    <p class="demo__hint">chips <b>${CHIP_LEVELS[ui.chipLevel]}</b><br />usage <b>${USAGE_LEVELS[ui.usageLevel]}</b><br />scenario <b>${sim.paused ? 'paused' : 'running'} · ${Math.floor(sim.t / 1000)}s of ${LOOP_S}s</b></p>`,
  );
}

export function start() {
  ui.demoOpen = window.innerWidth >= 1100;
  const conn = $('#conn');
  conn.className = 'conn live';
  conn.lastChild.textContent = 'demo';
  conn.title = 'Demo mode: fake data generated in the page, no server connection';
  const tag = document.createElement('span');
  tag.className = 'demo-tag';
  tag.title = 'Demo mode (?demo): nothing here is real, the data is generated in the page';
  tag.textContent = 'demo data';
  $('#ro').after(tag);
  extra.render = renderDemo;
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-demo],[data-demo-toggle]');
    if (!t) return;
    if ('demoToggle' in t.dataset) ui.demoOpen = !ui.demoOpen;
    else demo[t.dataset.demo]?.();
    renderAll();
  });
  seed();
  renderAll();
  setInterval(tick, 250);
}
