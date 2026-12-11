/* devcrew dashboard: state, stream reducers and selectors. No DOM here, so vitest can import it.
   The server sends: /api/state (snapshot) and the SSE messages crew, board, limits, projects, turn. */
import { pluralLabel, t, tf } from './i18n.js';

// ---------- constants ----------
/** Editor keys stay as the hooks name them; only the labels people read change (Cursor is now Grok Build). */
export const SRC = {
  claude: { name: 'Claude Code', color: 'var(--claude)' },
  cursor: { name: 'Grok Build', color: 'var(--cursor)' },
  kiro: { name: 'Kiro', color: 'var(--kiro)' },
  codex: { name: 'Codex', color: 'var(--codex)' },
  antigravity: { name: 'Antigravity', color: 'var(--antigravity)' },
};
export const SRC_ORDER = Object.keys(SRC);
export const srcName = (src) => SRC[src]?.name ?? (src === 'devcrew' ? 'devcrew' : String(src ?? ''));
export const COLS = ['backlog', 'todo', 'doing', 'review', 'qa', 'done'];
export const COL_OWNER = { backlog: 'po', todo: 'tech-lead', doing: 'dev', review: 'tech-lead', qa: 'qa' };
export const PROJECT_COLORS = ['#05f5ff', '#ffb22e', '#b6ff3b', '#ff5fa2', '#4da3ff', '#ff7a45', '#2ee6a6', '#c58bff', '#ffe14d', '#7cf0ff'];
export const LIVE_MS = 30 * 60 * 1000;
export const STALE_MS = 30 * 60 * 1000;
export const WAIT_MS = 2 * 3600 * 1000;
export const DAY_MS = 24 * 3600 * 1000;
/** After its last role stops, a turn is not shown as "Coordinator working" for this long: the next role usually starts right away. */
export const HANDOVER_GAP_MS = 2500;
/** A finished turn stays in Live this long, dimmed, before it lives only in History. */
export const DONE_GRACE_MS = 25000;
/** Like the server: after this long without events, a session's subagents count as gone. */
const IDLE_MS = 30 * 60 * 1000;
export const TOK_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite'];
export const SHORT_METER = { '5-hour window': '5h' };
const MILESTONES = ['prompt', 'subagent.start', 'subagent.stop', 'tool.error', 'stop', 'waiting'];
/** Station order of the built-in roles; custom roles follow, the main agent (Coordinator) comes last. */
const ROLE_ORDER = ['po', 'tech-lead', 'dev', 'security', 'qa'];
/** Old role ids that still mean a current role (the Intern became the Coordinator). */
const ROLE_ALIASES = { intern: 'coordinator' };

// ---------- formatting (pure) ----------
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Model ids people read: "claude-opus-4-5" → "opus 4.5". */
export const modelName = (m) =>
  String(m)
    .replace(/^(qdev::|us\.anthropic\.|anthropic\.)/, '')
    .replace(/^claude-/, '')
    .replace(/-(\d+)-(\d+)(?=$|-\d{8})/, ' $1.$2')
    .replace(/-(\d+)(\.\d+)?$/, ' $1$2')
    .replace(/-\d{8}$/, '');
export const fmtTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
export const tokTotal = (t) => (t ? TOK_KEYS.reduce((n, k) => n + (t[k] ?? 0), 0) : 0);
export const sumTokens = (models) => Object.values(models ?? {}).reduce((n, t) => n + tokTotal(t), 0);
const PLURAL_WORDS = {
  agent: ['dash.plural.agent', 'dash.plural.agents'],
  card: ['dash.plural.card', 'dash.plural.cards'],
  project: ['dash.plural.project', 'dash.plural.projects'],
  session: ['dash.plural.session', 'dash.plural.sessions'],
  editor: ['dash.plural.editor', 'dash.plural.editors'],
  comment: ['dash.plural.comment', 'dash.plural.comments'],
};
export const plural = (n, word) => {
  const keys = PLURAL_WORDS[word];
  if (keys && t(keys[0]) !== keys[0]) return pluralLabel(n, keys[0], keys[1]);
  return `${n} ${word}${n === 1 ? '' : 's'}`;
};
export function ago(at) {
  const ms = typeof at === 'number' ? at : Date.parse(String(at ?? ''));
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 50) return t('dash.time.now');
  if (s < 3600) return tf('dash.time.minutesAgo', { n: Math.round(s / 60) });
  if (s < 86400) return tf('dash.time.hoursAgo', { n: Math.round(s / 3600) });
  return tf('dash.time.daysAgo', { n: Math.round(s / 86400) });
}
/** A duration people read: 42s, 6m, 1h 12m, 2d 3h. */
export function dur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}
export const clock = (t, sec = true) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}), hourCycle: 'h23' });
/** Time for today, date and time for older moments. */
export function stamp(t) {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString() ? clock(t, false) : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${clock(t, false)}`;
}
/** For the tight header of a flow node: the time today, only the date before that. */
export const stampShort = (t) => (new Date(t).toDateString() === new Date().toDateString() ? clock(t, false) : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }));
export const initials = (name) => {
  const parts = String(name).split(/[^a-z0-9]+/i).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : String(name).slice(0, 2)).toUpperCase();
};
export const clampPct = (n) => Math.max(0, Math.min(100, n));
export const pctLevel = (pct) => (pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : '');
const ms = (t) => (typeof t === 'number' ? t : +new Date(t));

// ---------- state ----------
/** Set by main.js: re-render soon, and walk a card from one station to another. */
export const hooks = { invalidate: () => {}, handoff: (_from, _to, _cardId) => {} };

const freshUi = () => ({
  current: null, // null = every project
  pop: null, // 'projects' | 'usage' | 'filter'
  popAnchor: null,
  popSection: null,
  projSearch: '',
  rowMenu: null,
  rowConfirm: null,
  modal: null, // { type: 'role' | 'card' | 'session', id, node, back }
  opener: { pop: null, modal: null },
  activityOpen: true,
  tab: 'board', // narrow screens: 'board' | 'activity'
  raw: false,
  actMode: 'live', // 'live' | 'history'
  actPaused: false,
  pauseSeq: 0,
  pausedAt: 0,
  frozenLive: null,
  openTurn: null,
  showAllTurns: false,
  srcOff: new Set(),
  openSession: null,
  openGroups: new Set(),
  openSecs: new Set(),
  showAllDone: false,
  motion: true,
  chipLevel: 0,
  usageLevel: 0,
  moved: {}, // card key -> highlight until
  seat: {}, // role id -> { at, idleAt, el }
  seatSnap: true,
  laid: {},
  usageOpen: null,
  recv: {},
  panelId: null,
  /** Hub filter: all | primary | peer */
  hubEnvFilter: 'all',
  /** Dashboard opened from primary or peer environment */
  panelEnvId: 'primary',
  /** Peer environment is view-only on the dashboard */
  readOnlyEnv: false,
});
export const state = {
  projects: [],
  panels: [],
  environments: null,
  _savedPrimary: null,
  teamTemplates: [],
  panelRoles: {},
  boards: {},
  roles: {},
  defaultRoles: [],
  sessions: new Map(),
  events: [],
  milestones: [],
  turns: [],
  seq: 0,
  limits: {},
  booting: false,
  ui: freshUi(),
};
export const ui = state.ui;
const projectColors = new Map();

/** Back to an empty dashboard (tests). Keeps the UI preferences. */
export function resetState() {
  Object.assign(state, { projects: [], panels: [], teamTemplates: [], panelRoles: {}, boards: {}, roles: {}, defaultRoles: [], events: [], milestones: [], turns: [], seq: 0, limits: {}, booting: false });
  state.sessions = new Map();
  projectColors.clear();
  const keep = { motion: ui.motion };
  for (const k of Object.keys(ui)) delete ui[k];
  Object.assign(ui, freshUi(), keep);
}

// ---------- roles ----------
export const canonRole = (x) => (x ? (ROLE_ALIASES[String(x).toLowerCase()] ?? x) : x);
/** True when an id or agent name (or an old alias of it) is this role. */
export const isRole = (r, x) => !!r && !!x && (canonRole(r.id) === canonRole(x) || canonRole(r.name) === canonRole(x));
/** The server's role (id, name, title, short, color, readonly, main, modelLevel) plus what the views read. */
const viewRole = (r) => ({
  ...r,
  id: canonRole(r.id),
  label: String(r.title ?? r.id).replace(/ Engineer$/, ''),
  level: r.modelLevel ?? null,
  edits: r.main ? 'small chores' : r.readonly ? 'no' : 'yes',
});
function orderRoles(list) {
  const rank = (r) => (r.main ? 1000 : ROLE_ORDER.includes(r.id) ? ROLE_ORDER.indexOf(r.id) : 100);
  return list.map((r, i) => [r, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([r]) => r);
}
const roleCache = { key: null, list: [] };
const SOFTWARE_TEAM = 'software-delivery';

/** Project still has software-delivery roles on disk but config points at another team template. */
function legacySoftwareRolesOnDisk(pid, teamTemplateId) {
  if (!teamTemplateId || teamTemplateId === SOFTWARE_TEAM) return false;
  const disk = state.roles[pid];
  if (!disk?.length) return true;
  const soft = new Set(
    (state.teamTemplates.find((t) => t.id === SOFTWARE_TEAM)?.benchmarkRoles ?? []).map(canonRole),
  );
  return disk.every((r) => soft.has(canonRole(r.id)));
}

export const rolesFor = (pid) => {
  const p = projectById(pid);
  const tid = p?.teamTemplateId;
  if (tid === CUSTOM_PANEL_TEAM && p?.panelId) {
    const fromPanel = rolesForPanel(p.panelId);
    if (fromPanel.length) return fromPanel;
  }
  if (tid && legacySoftwareRolesOnDisk(pid, tid)) {
    const fromTemplate = rolesForTeamTemplate(tid);
    if (fromTemplate.length) return fromTemplate;
  }
  return orderRoles((state.roles[pid] ?? state.defaultRoles).map(viewRole));
};
/** Stations of the scope: the selected project's roles, or every role of the projects in view (custom ones included). */
export function scopeRoles() {
  const p = currentProject();
  const key = `${ui.panelId ?? ''}|${ui.current}|${state.projects.length}|${Object.keys(state.roles).length}|${state.defaultRoles.length}|${state.rolesRev ?? 0}|${state.teamTemplates.length}|${Object.keys(state.panelRoles ?? {}).length}`;
  if (roleCache.key === key) return roleCache.list;
  let list;
  if (p) list = rolesFor(p.id);
  else if (ui.panelId) list = rolesForPanel(ui.panelId);
  else {
    const seen = new Map();
    const add = (r) => {
      const v = viewRole(r);
      if (![...seen.values()].some((x) => isRole(x, v.id) || isRole(x, v.name))) seen.set(v.id, v);
    };
    state.defaultRoles.forEach(add);
    for (const x of state.projects) if (!x.archived && !x.watched && inPanel(x)) (state.roles[x.id] ?? []).forEach(add);
    list = orderRoles([...seen.values()]);
  }
  Object.assign(roleCache, { key, list });
  return list;
}
/** A role by id or agent name: the scope's first, then any project's. Null for roles nobody defines (they render muted). */
export function roleById(id) {
  if (!id) return null;
  const hit = scopeRoles().find((r) => isRole(r, id));
  if (hit) return hit;
  for (const list of [state.defaultRoles, ...Object.values(state.roles)]) {
    const r = list.find((x) => isRole(x, id));
    if (r) return viewRole(r);
  }
  return null;
}

// ---------- selectors ----------
export const projectById = (id) => state.projects.find((p) => p.id === id) ?? null;
export const projectOfPath = (path) => state.projects.find((p) => p.path === path) ?? null;
export const currentProject = () => projectById(ui.current);
export const projectColor = (pid) => projectColors.get(pid) ?? 'var(--muted)';
export const pathColor = (path) => projectColor(projectOfPath(path)?.id);
export const projectName = (path) => projectOfPath(path)?.name ?? (path ? String(path).split(/[\\/]/).pop() : '');
/** Archived projects stay out of the main view unless one is selected. */
export const inScope = (path) => {
  const p = projectOfPath(path);
  if (!p || p.archived) return false;
  if (ui.panelId && p.panelId !== ui.panelId) return false;
  return currentProject() ? path === currentProject().path : true;
};
export const panelById = (id) => state.panels.find((p) => p.id === id) ?? null;

export const envPeer = () => state.environments?.peer ?? null;
export const hasPeerEnvironment = () => {
  const p = envPeer();
  return !!p && (p.panels?.length > 0 || p.projects?.length > 0);
};

function withEnvId(list, envId) {
  return (list ?? []).map((x) => ({ ...x, envId }));
}

/** Hub environment filter: all | primary | peer */
export function hubEnvFilter() {
  return ui.hubEnvFilter ?? 'all';
}

export function setHubEnvFilter(next) {
  const v = next === 'peer' || next === 'primary' ? next : 'all';
  ui.hubEnvFilter = v;
  try {
    localStorage.setItem('devcrew-hub-env', v);
  } catch {}
}

export function loadHubEnvFilter() {
  try {
    const v = localStorage.getItem('devcrew-hub-env');
    if (v === 'peer' || v === 'primary' || v === 'all') ui.hubEnvFilter = v;
  } catch {}
}

export function hubPanelsForFilter() {
  const f = hubEnvFilter();
  const pri = withEnvId(state.panels, 'primary');
  const peer = withEnvId(envPeer()?.panels, 'peer');
  if (f === 'primary') return pri;
  if (f === 'peer') return peer;
  return [...pri, ...peer];
}

export function hubProjectsForFilter() {
  const f = hubEnvFilter();
  const pri = withEnvId(state.projects, 'primary');
  const peer = withEnvId(envPeer()?.projects, 'peer');
  if (f === 'primary') return pri;
  if (f === 'peer') return peer;
  return [...pri, ...peer];
}

export function hubBoardForProject(pid, envId = 'primary') {
  if (envId === 'peer') return envPeer()?.boards?.[pid];
  return state.boards[pid];
}

export function projectByIdEnv(id, envId = 'primary') {
  if (envId === 'peer') return envPeer()?.projects?.find((p) => p.id === id) ?? null;
  return projectById(id);
}

/** Projects not linked to any hub panel (inbox). */
export function hubInboxProjects() {
  return hubProjectsForFilter().filter((p) => !p.archived && !p.watched && !p.panelId);
}

/** Live activity for hub panel tiles (primary uses SSE sessions; peer uses snapshot sessions). */
export function panelIsLiveForEnv(panel, envId = 'primary', now = Date.now()) {
  if (!panel?.projectIds?.length) return false;
  const paths = new Set(panel.projectIds.map((id) => projectByIdEnv(id, envId)?.path).filter(Boolean));
  const list = envId === 'peer' ? (envPeer()?.sessions ?? []) : sessions();
  return list.some((s) => s.project && paths.has(s.project) && (isBusy(s, now) || now - s.lastAt < LIVE_MS));
}

function applyPeerDashboard(peer) {
  state.projects = peer.projects ?? [];
  state.panels = peer.panels ?? [];
  state.boards = peer.boards ?? {};
  state.panelRoles = peer.panelRoles ?? {};
  state.roles = peer.roles ?? {};
  state.sessions = new Map((peer.sessions ?? []).map((x) => [x.key, { ...x, agents: x.agents ?? [], active: x.active ?? [], models: x.models ?? {} }]));
  state.seq = 0;
  state.events = (peer.events ?? []).map((e) => ({ ...e, role: canonRole(e.role), seq: ++state.seq }));
  state.turns = peer.turns ?? [];
  state.milestones = state.events.filter((e) => MILESTONES.includes(e.kind)).map((e) => milestoneOf(e));
}

export function mountPeerEnvironmentForDashboard() {
  const peer = envPeer();
  if (!peer) return false;
  if (!state._savedPrimary) {
    state._savedPrimary = {
      projects: state.projects,
      panels: state.panels,
      boards: state.boards,
      panelRoles: state.panelRoles,
      roles: state.roles,
      sessions: state.sessions,
      events: state.events,
      turns: state.turns,
      milestones: state.milestones,
      seq: state.seq,
    };
  }
  applyPeerDashboard(peer);
  ui.panelEnvId = 'peer';
  ui.readOnlyEnv = true;
  return true;
}

export function restorePrimaryEnvironmentAfterPeer() {
  const s = state._savedPrimary;
  if (!s) return;
  state.projects = s.projects;
  state.panels = s.panels;
  state.boards = s.boards;
  state.panelRoles = s.panelRoles;
  state.roles = s.roles;
  state.sessions = s.sessions;
  state.events = s.events;
  state.turns = s.turns;
  state.milestones = s.milestones;
  state.seq = s.seq;
  state._savedPrimary = null;
  ui.panelEnvId = 'primary';
  ui.readOnlyEnv = false;
}

/** Matches server `panelActivity`: linked project with a busy or recently live session. */
export function panelIsLive(panel, now = Date.now()) {
  if (!panel?.projectIds?.length) return false;
  const paths = new Set(panel.projectIds.map((id) => projectById(id)?.path).filter(Boolean));
  return sessions().some((s) => s.project && paths.has(s.project) && (isBusy(s, now) || now - s.lastAt < LIVE_MS));
}

const roleColor = (id) => {
  for (const list of [state.defaultRoles, ...Object.values(state.roles)]) {
    const r = list.find((x) => canonRole(x.id) === canonRole(id));
    if (r?.color) return r.color;
  }
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return PROJECT_COLORS[Math.abs(h) % PROJECT_COLORS.length];
};

const roleLabel = (id) => {
  for (const list of [state.defaultRoles, ...Object.values(state.roles)]) {
    const r = list.find((x) => canonRole(x.id) === canonRole(id));
    if (r) return viewRole(r);
  }
  const title = String(id)
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return viewRole({ id, name: id, title, short: id.slice(0, 3).toUpperCase(), color: roleColor(id), main: id === 'coordinator' });
};

/** Benchmark roles of a team template (for the panel hub and floor when no project is filtered). */
export function rolesForTeamTemplate(teamTemplateId) {
  const meta = state.teamTemplates.find((t) => t.id === teamTemplateId);
  const ids = meta?.benchmarkRoles ?? [];
  return orderRoles(ids.map((id) => roleLabel(id)));
}

const CUSTOM_PANEL_TEAM = 'custom';

export function rolesForPanel(panelId) {
  const panel = panelById(panelId);
  if (!panel) return [];
  const fromApi = state.panelRoles?.[panelId];
  if (fromApi?.length) return orderRoles(fromApi.map((r) => viewRole(r)));
  if (panel.teamTemplateId === CUSTOM_PANEL_TEAM) return [];
  return rolesForTeamTemplate(panel.teamTemplateId);
}

/** Hub tile roles when panels may come from the peer snapshot (not in `state.panels`). */
export function rolesForHubPanel(panel) {
  if (!panel) return [];
  const envId = panel.envId ?? 'primary';
  if (envId !== 'peer') return rolesForPanel(panel.id);
  const fromApi = envPeer()?.panelRoles?.[panel.id];
  if (fromApi?.length) return orderRoles(fromApi.map((r) => viewRole(r)));
  if (panel.teamTemplateId === CUSTOM_PANEL_TEAM) return [];
  return rolesForTeamTemplate(panel.teamTemplateId);
}
export const sessions = () => [...state.sessions.values()];
export const isLive = (s, now = Date.now()) => !s.ended && now - s.lastAt < LIVE_MS;
/** A turn in progress: this is what puts a project in the bar and a figure to work. */
export const isBusy = (s, now = Date.now()) => isLive(s, now) && (!!s.busy || (s.agents?.length ?? 0) > 0);
export const isWaiting = (s, now = Date.now()) => !!s.waiting && !s.ended && now - (s.waitingAt ?? s.lastAt) < WAIT_MS;
export const waitingSessions = () => sessions().filter((s) => isWaiting(s)).sort((a, b) => (b.waitingAt ?? 0) - (a.waitingAt ?? 0));
export const waitingIn = (path) => waitingSessions().some((s) => s.project === path);
export const running = (path) => sessions().some((s) => s.project === path && isBusy(s));
export const srcShown = (src) => !ui.srcOff.has(src);
export const openCard = (c) => c.status !== 'done' && c.status !== 'cancelled';
/** Cards are keyed "<project id>/<card id>": two projects can both have a C-001. */
export const cardKeyOf = (path, id) => {
  const p = projectOfPath(path);
  return p && id ? `${p.id}/${id}` : null;
};
export function cards(scoped = true) {
  return state.projects
    .filter((p) => !p.watched && (!scoped || inScope(p.path)))
    .flatMap((p) => (state.boards[p.id]?.cards ?? []).map((c) => ({ ...c, pid: p.id, key: `${p.id}/${c.id}` })));
}
export function cardByKey(key) {
  const [pid, id] = String(key ?? '').split('/');
  const c = (state.boards[pid]?.cards ?? []).find((x) => x.id === id);
  return c ? { ...c, pid, key } : null;
}
export const cardTokens = (c) => sumTokens(c.tokens);
/** Every instance of a role at work right now. The Coordinator is a busy session with no subagent running. */
export function instances(role, scoped = true, now = Date.now(), onlyPaths = null) {
  if (!role) return [];
  const out = [];
  for (const s of sessions()) {
    if (!isBusy(s, now) || (onlyPaths && !onlyPaths.has(s.project)) || (scoped && !inScope(s.project))) continue;
    if (role.main) {
      // Between two roles of the same turn the main agent only passes the work on: not "working on its own".
      if (s.agents?.length || now < (s.gapUntil ?? 0)) continue;
      const pid = projectOfPath(s.project)?.id;
      const c = (state.boards[pid]?.cards ?? []).find((x) => x.session === s.key && openCard(x));
      out.push({ s, id: `${s.key}#main`, role: role.id, model: s.model ?? null, card: c ? `${pid}/${c.id}` : null, last: s.action || s.turn?.prompt || s.last || 'working', startedAt: s.turn?.startedAt ?? s.lastAt });
    } else {
      for (const a of s.agents ?? []) if (isRole(role, a.role)) out.push({ s, ...a, model: a.model ?? null, card: a.card ? cardKeyOf(s.project, a.card) : null, last: a.last ?? '' });
    }
  }
  return out.sort((a, b) => a.startedAt - b.startedAt);
}

/** Live instances for a role limited to projects linked to a panel (hub preview = dashboard scope). */
export function instancesInPanel(role, panelId, now = Date.now()) {
  const panel = panelById(panelId);
  if (!panel?.projectIds?.length) return [];
  const paths = new Set(panel.projectIds.map((id) => projectById(id)?.path).filter(Boolean));
  if (!paths.size) return [];
  return instances(role, false, now, paths);
}

/** What the role modal says the instance is doing: its last action, or why devcrew cannot tell. */
export function doingNow(i) {
  if (i.last) return i.last;
  const n = i.s.agents?.length ?? 0;
  if (i.s.source === 'codex' || i.s.source === 'antigravity' || n > 1) return tf('dash.role.notReported', { editor: srcName(i.s.source) });
  return t('dash.role.starting');
}
/** Role marks of one project, for the chips: [{ role, n }]. */
export function marksOf(path) {
  const p = projectOfPath(path);
  return rolesFor(p?.id).map((r) => ({ role: r, n: instances(r, false).filter((i) => i.s.project === path).length })).filter((m) => m.n);
}
export function roleStatus(role) {
  const list = instances(role);
  const held = cards().filter((c) => isRole(role, c.assignee) && openCard(c));
  const last = state.events.findLast((e) => isRole(role, e.role) && inScope(e.project));
  if (list.length > 1) {
    return {
      n: list.length,
      held,
      last,
      text: tf('dash.role.activeMany', { n: list.length, projects: plural(new Set(list.map((i) => i.s.project)).size, 'project') }),
    };
  }
  if (list.length === 1) {
    const i = list[0];
    const id = i.card ? i.card.split('/')[1] : null;
    return {
      n: 1,
      held,
      last,
      text: [t('dash.role.working'), currentProject() ? srcName(i.s.source) : projectName(i.s.project), id].filter(Boolean).join(' · '),
    };
  }
  let text = t('dash.role.idle');
  if (held.length) text += held.length === 1 ? tf('dash.role.holdsOne', { id: held[0].id }) : tf('dash.role.holdsMany', { n: held.length });
  if (last) text += tf('dash.role.idleSince', { dur: dur(Date.now() - last.at).split(' ')[0] });
  return { n: 0, held, last, text };
}
/** Cards somebody is working on right now. */
export function activeCardKeys() {
  const set = new Set();
  for (const s of sessions()) {
    if (!isBusy(s)) continue;
    for (const a of s.agents ?? []) if (a.card) set.add(cardKeyOf(s.project, a.card));
    if (!s.agents?.length) {
      const pid = projectOfPath(s.project)?.id;
      const c = (state.boards[pid]?.cards ?? []).find((x) => x.session === s.key && openCard(x));
      if (c) set.add(`${pid}/${c.id}`);
    }
  }
  set.delete(null);
  return set;
}
/** Editors used in the last 24 hours (in the selected project). */
export function activeSources() {
  const since = Date.now() - DAY_MS;
  const seen = new Set(sessions().filter((s) => s.lastAt >= since && inScope(s.project)).map((s) => s.source));
  return SRC_ORDER.filter((x) => seen.has(x));
}
export const isStale = (lim) => !!lim?.updatedAt && !!lim.meters?.length && Date.now() - lim.updatedAt > STALE_MS;
/** Why the numbers may be behind, in plain words. */
export function staleText(lim) {
  const when = tf('dash.stale.when', { ago: ago(lim.updatedAt) });
  if (lim.source === 'app') return `${when} ${t('dash.stale.appExtra')}`;
  if (lim.source === 'rollout') return `${when} ${t('dash.stale.rolloutExtra')}`;
  if (lim.source === 'statusline') return `${when} ${t('dash.stale.statuslineExtra')}`;
  return when;
}
/** Sessions, models and tokens one editor had in the last 24 hours (in the selected project). */
export function editorUsage(src) {
  const since = Date.now() - DAY_MS;
  const models = {};
  let count = 0;
  let current = null;
  let live = false;
  for (const s of sessions().sort((a, b) => b.lastAt - a.lastAt)) {
    if (s.source !== src || s.lastAt < since || !inScope(s.project)) continue;
    count++;
    current ??= s.model;
    if (isBusy(s)) live = true;
    for (const [m, t] of Object.entries(s.models ?? {})) {
      const acc = (models[m] ??= { tokens: 0, sessions: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      acc.tokens += tokTotal(t);
      for (const k of TOK_KEYS) acc[k] += t[k] ?? 0;
      acc.sessions++;
    }
  }
  return { sessions: count, live, current, models: Object.entries(models).sort((a, b) => b[1].tokens - a[1].tokens) };
}
/** One entry per editor used in the last 24 hours. Editors in use now come first. */
export function gaugeModel() {
  const list = activeSources().map((src) => {
    const lim = state.limits[src] ?? { meters: [] };
    const worst = lim.meters?.length ? Math.max(...lim.meters.map((m) => clampPct(m.percent))) : null;
    return { src, lim, worst, level: worst === null ? '' : pctLevel(worst), live: editorUsage(src).live, stale: isStale(lim), wait: waitingSessions().some((s) => s.source === src) };
  });
  return [...list.filter((g) => g.live), ...list.filter((g) => !g.live)];
}
/** The chips of the top bar: the selected project, and every project in view with a turn running or an agent waiting. */
const inPanel = (p) => !ui.panelId || p.panelId === ui.panelId;

export function chipModel() {
  return state.projects
    .filter((p) => inPanel(p) && (p.id === ui.current || (!p.archived && (running(p.path) || waitingIn(p.path)))))
    .map((p) => ({ p, run: running(p.path), wait: waitingIn(p.path), on: p.id === ui.current, marks: marksOf(p.path) }));
}
export function projectStatus(p) {
  const wait = waitingIn(p.path);
  const run = running(p.path);
  const last = Math.max(0, ...sessions().filter((s) => s.project === p.path).map((s) => s.lastAt));
  return {
    wait,
    run,
    text: wait ? t('dash.status.waitingYou') : run ? t('dash.status.running') : last ? tf('dash.status.idleAgo', { ago: ago(last) }) : t('dash.status.idle'),
  };
}
/** The Projects popover: Active now, Idle, Watched, Archived. */
export function projectGroups(q = '') {
  const query = q.trim().toLowerCase();
  const all = state.projects.filter((p) => inPanel(p) && (!query || p.name.toLowerCase().includes(query)));
  const active = (p) => !p.archived && (running(p.path) || waitingIn(p.path));
  return [
    ['active', t('dash.group.active'), all.filter(active), ''],
    ['idle', t('dash.group.idle'), all.filter((p) => !p.archived && !p.watched && !active(p)), ''],
    ['watched', t('dash.group.watched'), all.filter((p) => !p.archived && p.watched && !active(p)), t('dash.group.watchedHint')],
    ['archived', t('dash.group.archived'), all.filter((p) => p.archived), t('dash.group.archivedHint')],
  ];
}

// ---------- card flow ----------
const blankWork = () => ({ roles: [], editors: [], models: {} });
/** A visit's work as the views read it: roles, editors and models (with tokens). */
const workOf = (w) => ({ roles: Array.isArray(w?.roles) ? w.roles : [], editors: Array.isArray(w?.editors) ? w.editors : w?.src ? [w.src] : [], models: w?.models && typeof w.models === 'object' ? w.models : {} });
function addModels(acc, models) {
  for (const [m, t] of Object.entries(models ?? {})) {
    const a = (acc[m] ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    for (const k of TOK_KEYS) a[k] += t?.[k] ?? 0;
  }
}
const backLabel = (v) =>
  v.from === 'qa'
    ? t('dash.flow.qaRejected')
    : canonRole(v.by) === 'security'
      ? t('dash.flow.securityProblems')
      : v.from === 'review'
        ? t('dash.flow.reviewSentBack')
        : t('dash.flow.sentBack');
/**
 * The card's journey: one visit per history entry, one node per column, edges between columns.
 * Each visit reads its `work` (0.11 and later). A column visited once without `work` takes the
 * card's `stages[column]`; a column visited several times with any visit lacking `work` shows the
 * stage totals on the node, marked `legacy` ("totals, recorded before 0.11").
 */
export function cardFlow(card, now = Date.now()) {
  const closed = !openCard(card);
  const H = card.history ?? [];
  const comments = card.comments ?? [];
  const visits = H.map((h, i) => {
    const at = ms(h.at);
    const next = H[i + 1] ?? null;
    const until = next ? ms(next.at) : Infinity;
    return {
      i, stage: h.to, from: h.from, by: canonRole(h.by), note: h.note, at, exit: next ? { ...next, by: canonRole(next.by) } : null,
      end: next ? until : closed ? at : now,
      hasWork: !!h.work,
      work: h.work ? workOf(h.work) : blankWork(),
      comments: comments.filter((c) => ms(c.at) >= at && ms(c.at) < until),
    };
  });
  const nodes = [];
  for (const v of visits) {
    let n = nodes.find((x) => x.stage === v.stage);
    if (!n) nodes.push((n = { stage: v.stage, visits: [] }));
    n.visits.push(v);
  }
  const idx = (stage) => nodes.findIndex((n) => n.stage === stage);
  const edges = [];
  visits.forEach((v, i) => {
    if (!i) return;
    const a = idx(visits[i - 1].stage);
    const b = idx(v.stage);
    let e = edges.find((x) => x.a === a && x.b === b);
    if (!e) edges.push((e = { a, b, steps: [], back: b < a, label: '' }));
    e.steps.push(i);
    if (e.back) e.label = backLabel(v);
  });
  const stages = card.stages ?? {};
  for (const n of nodes) {
    n.models = {};
    n.roles = [];
    n.srcs = [];
    n.time = 0;
    n.legacy = false;
    const st = stages[n.stage];
    const missing = n.visits.filter((v) => !v.hasWork);
    if (missing.length && st && n.visits.length === 1) {
      // One visit from before 0.11: the stage is that visit.
      n.visits[0].work = { roles: st.roles ?? [], editors: [], models: st.models ?? {} };
      n.visits[0].fromStage = true;
    }
    for (const v of n.visits) {
      n.time += v.end - v.at;
      for (const r of v.work.roles) if (!n.roles.includes(canonRole(r))) n.roles.push(canonRole(r));
      for (const s of v.work.editors) if (!n.srcs.includes(s)) n.srcs.push(s);
    }
    if (missing.length && n.visits.length > 1 && st) {
      // Several visits and some of them recorded before 0.11: the node shows the column's totals.
      n.legacy = true;
      addModels(n.models, st.models);
      for (const r of st.roles ?? []) if (!n.roles.includes(canonRole(r))) n.roles.push(canonRole(r));
    } else for (const v of n.visits) addModels(n.models, v.work.models);
    n.tokens = sumTokens(n.models);
  }
  const first = visits[0]?.at ?? ms(card.createdAt);
  const total = (closed ? (visits.at(-1)?.at ?? first) : now) - first;
  // "todo → doing → qa ↩ doing → qa → done": a return is marked with ↩.
  const path = visits.map((v, i) => (i ? (idx(v.stage) < idx(visits[i - 1].stage) ? ' ↩ ' : ' → ') : '') + v.stage).join('');
  return { visits, nodes, edges, closed, total, path };
}

// ---------- stream reducers ----------
export function receive(type, data) {
  // SSE is always from the primary server; do not mix it into a mounted peer dashboard.
  if (ui.readOnlyEnv && type !== 'limits') return;
  if (type === 'crew') onCrew(data);
  else if (type === 'board') onBoard(data);
  else if (type === 'limits') state.limits = data ?? {};
  else if (type === 'projects') onProjects(data);
  else if (type === 'panels') (state.panels = data ?? []);
  else if (type === 'panelRoles') {
    state.panelRoles = data ?? {};
    state.rolesRev = (state.rolesRev ?? 0) + 1;
  }
  else if (type === 'turn') onTurn(data);
  hooks.invalidate();
}
export function onProjects(list) {
  state.projects = list ?? [];
  for (const p of state.projects) if (!projectColors.has(p.id)) projectColors.set(p.id, PROJECT_COLORS[projectColors.size % PROJECT_COLORS.length]);
  if (ui.current && !projectById(ui.current)) ui.current = null;
}
function onCrew(e) {
  if (e.role) e.role = canonRole(e.role);
  e.seq = ++state.seq;
  state.events.push(e);
  if (state.events.length > 3000) state.events.splice(0, 1000);
  applySession(e);
  if (MILESTONES.includes(e.kind)) pushMilestone(milestoneOf(e));
}
const milestoneOf = (e) => ({ ...e, card: e.card ? cardKeyOf(e.project, e.card) : null });
export function pushMilestone(m) {
  m.seq ??= ++state.seq;
  state.milestones.push(m);
  if (state.milestones.length > 300) state.milestones.splice(0, 100);
}
function onTurn(t) {
  if (!t || state.turns.some((x) => x.id === t.id)) return;
  t.seq = ++state.seq;
  state.turns.push(t);
  if (state.turns.length > 200) state.turns.splice(0, 50);
}
const blankTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
function newSession(e) {
  return { key: `${e.source}:${e.session}`, source: e.source, id: e.session, project: e.project, startedAt: e.at, lastAt: e.at, ended: false, prompts: 0, tools: 0, edits: 0, errors: 0, last: '', prompt: '', busy: false, active: [], agents: [], models: {}, model: null, waiting: null };
}
/** Mirrors the server's session bookkeeping (counters, subagent instances) so live events update the views without refetching. */
export function applySession(e) {
  if (!e.session) return;
  const key = `${e.source}:${e.session}`;
  let s = state.sessions.get(key);
  if (!s) state.sessions.set(key, (s = newSession(e)));
  s.models ??= {};
  s.agents ??= [];
  s.active ??= [];
  if (e.kind === 'usage' && e.models) {
    s.models = structuredClone(e.models);
    if (e.current) s.model = e.current;
    else s.model ??= Object.entries(e.models).sort((a, b) => (b[1].turns ?? 0) - (a[1].turns ?? 0))[0]?.[0] ?? null;
    return;
  }
  if (e.model) {
    s.models[e.model] ??= blankTokens();
    if (!e.kind.startsWith('subagent.')) s.model = e.model;
  }
  if (e.tokens) {
    const t = (s.models[e.model ?? s.model ?? 'unknown'] ??= blankTokens());
    for (const k of [...TOK_KEYS, 'turns']) t[k] = (t[k] ?? 0) + (e.tokens[k] ?? 0);
  }
  s.lastAt = Math.max(s.lastAt, e.at);
  s.project ??= e.project;
  if (e.project && e.project !== s.project && projectOfPath(e.project) && !projectOfPath(e.project).watched) s.project = e.project;
  if (e.kind !== 'session.end') s.ended = false;
  if (e.kind === 'waiting') (s.waiting = e.title), (s.waitingAt = e.at);
  else if (e.kind !== 'other') s.waiting = null;
  switch (e.kind) {
    case 'prompt':
      s.prompts++;
      s.last = e.title;
      s.prompt = e.detail ?? e.title;
      s.busy = true;
      s.active = [];
      break;
    case 'stop':
      s.busy = false;
      break;
    case 'tool':
      s.tools++;
      break;
    case 'file.edit':
      s.tools++;
      s.edits++;
      break;
    case 'tool.error':
      s.tools++;
      s.errors++;
      break;
    case 'subagent.start':
      if (e.role) s.active.push(e.role);
      break;
    case 'subagent.stop': {
      const i = e.role ? s.active.indexOf(e.role) : -1;
      if (i !== -1) s.active.splice(i, 1);
      break;
    }
    case 'session.end':
      s.ended = true;
      s.busy = false;
      s.active = [];
      break;
  }
  trackAgents(s, e);
  trackLive(s, e);
}
/** Like the server: one entry per running subagent, paired by the editor's id or in order. */
function trackAgents(s, e) {
  switch (e.kind) {
    case 'prompt':
    case 'session.end':
      s.agents = [];
      return;
    case 'subagent.start': {
      if (!e.role) return;
      const id = e.agent ?? `${e.role}#${s.agents.length + 1}`;
      s.agents = s.agents.filter((a) => a.id !== id);
      s.agents.push({ id, role: e.role, startedAt: e.at, lastAt: e.at, ...(e.model ? { model: e.model } : {}), ...(e.card ? { card: e.card } : {}) });
      return;
    }
    case 'subagent.stop': {
      let i = e.agent ? s.agents.findIndex((a) => a.id === e.agent) : -1;
      if (i === -1 && e.role) i = s.agents.findIndex((a) => isRole({ id: a.role, name: a.role }, e.role));
      if (i !== -1) s.agents.splice(i, 1);
      if (!s.agents.length) s.gapUntil = e.at + HANDOVER_GAP_MS;
      return;
    }
    case 'stop':
      if (!s.active.length) s.agents = [];
      else s.agents = s.agents.filter((a) => e.at - a.lastAt <= IDLE_MS);
      return;
    case 'tool':
    case 'tool.error':
    case 'file.edit': {
      const named = !!e.agent;
      const inst = named ? s.agents.find((a) => a.id === e.agent) : e.source !== 'codex' && e.source !== 'antigravity' && s.agents.length === 1 ? s.agents[0] : undefined;
      if (!inst) return;
      inst.last = e.title;
      inst.lastAt = Math.max(inst.lastAt, e.at);
      if (named && e.model) inst.model = e.model;
    }
  }
}
/** The turn in progress, for Live: its prompt, counts and events. When it ends it stays in Live for DONE_GRACE_MS. */
export function trackLive(s, e) {
  if (e.kind === 'prompt') {
    s.action = '';
    s.doneAt = null;
    s.turn = { startedAt: e.at, prompt: e.detail ?? e.title, events: [], tools: 0, edits: 0, errors: 0 };
    return;
  }
  if (['tool', 'file.edit', 'tool.error'].includes(e.kind)) {
    s.action = e.title;
    if (s.turn && !s.turn.endedAt) {
      s.turn.tools++;
      if (e.kind === 'file.edit') s.turn.edits++;
      if (e.kind === 'tool.error') s.turn.errors++;
    }
  }
  if (s.turn && !s.turn.endedAt && e.kind !== 'usage') {
    s.turn.events.push(e);
    if (s.turn.events.length > 400) s.turn.events.splice(0, 100);
    if (!s.busy && !s.agents.length && (e.kind === 'stop' || e.kind === 'session.end' || e.kind === 'subagent.stop')) {
      s.turn.endedAt = e.at;
      s.doneAt = e.at;
    }
  }
}
/** What changed between two boards of one project: cards that moved and cards handed from one role to another. */
export function diffBoards(prev, next) {
  const moved = [];
  const handoffs = [];
  if (!prev || !next) return { moved, handoffs };
  const old = new Map((prev.cards ?? []).map((c) => [c.id, c]));
  for (const c of next.cards ?? []) {
    const o = old.get(c.id);
    if (!o || o.status !== c.status) moved.push({ card: c, from: o?.status ?? null, to: c.status, last: c.history?.at(-1) ?? null });
    const a = canonRole(o?.assignee);
    const b = canonRole(c.assignee);
    if (a && b && a !== b) handoffs.push({ from: a, to: b, card: c.id });
  }
  return { moved, handoffs };
}
/** A new board for one project. Moves become milestones; a card changing hands walks between stations. */
export function onBoard({ project: pid, board }) {
  const prev = state.boards[pid];
  state.boards[pid] = board;
  if (state.booting || !prev) return;
  const path = projectById(pid)?.path;
  const { moved, handoffs } = diffBoards(prev, board);
  for (const m of moved) {
    const key = `${pid}/${m.card.id}`;
    ui.moved[key] = Date.now() + 1600;
    setTimeout(() => hooks.invalidate(), 1700);
    pushMilestone({ at: Date.now(), kind: 'card.move', project: path, card: key, role: canonRole(m.last?.by), source: state.sessions.get(m.card.session)?.source, title: m.from ? `${m.card.id} ${m.from} → ${m.to}` : `${m.card.id} created in ${m.to}`, detail: m.last?.note });
  }
  if (path && inScope(path)) for (const h of handoffs) hooks.handoff(h.from, h.to, h.card);
}
/** Card moves of the last hours, from the boards of a snapshot: History's Recent has them too. */
export function boardMilestones() {
  const since = Date.now() - 6 * 3600 * 1000;
  for (const p of state.projects) {
    for (const c of state.boards[p.id]?.cards ?? []) {
      (c.history ?? []).forEach((h, i) => {
        const t = ms(h.at);
        if (!i || t < since) return;
        const src = h.work?.editors?.[0] ?? c.history[i - 1].work?.editors?.[0] ?? state.sessions.get(c.session)?.source;
        state.milestones.push({ at: t, kind: 'card.move', project: p.path, card: `${p.id}/${c.id}`, role: canonRole(h.by), source: src, title: `${c.id} ${h.from} → ${h.to}`, detail: h.note, seq: ++state.seq });
      });
    }
  }
}
/**
 * A full snapshot from /api/state: on load and after every reconnect. It replaces what the page
 * knew; no walker or "moved" highlight is replayed from it.
 */
export function loadSnapshot(s) {
  state.booting = true;
  try {
    if (ui.readOnlyEnv && state._savedPrimary) {
      state.environments = s.environments ?? null;
      if (state.environments?.primary) state.environments.primary.writable = true;
      if (state.environments?.peer) state.environments.peer.writable = false;
      const peer = envPeer();
      if (peer && ui.panelId) applyPeerDashboard(peer);
      return;
    }
    state.roles = s.roles ?? {};
    state.defaultRoles = s.defaultRoles ?? [];
    state.rolesRev = (state.rolesRev ?? 0) + 1;
    onProjects(s.projects ?? []);
    state.panels = s.panels ?? [];
    state.panelRoles = s.panelRoles ?? {};
    state.teamTemplates = s.teamTemplates ?? [];
    state.environments = s.environments ?? null;
    if (state.environments?.primary) {
      state.environments.primary.writable = true;
    }
    if (state.environments?.peer) {
      state.environments.peer.writable = false;
    }
    state.boards = s.boards ?? {};
    state.limits = s.limits ?? {};
    state.seq = 0;
    state.events = (s.events ?? []).map((e) => ({ ...e, role: canonRole(e.role), seq: ++state.seq }));
    state.sessions = new Map((s.sessions ?? []).map((x) => [x.key, { ...x, agents: (x.agents ?? []).map((a) => ({ ...a, role: canonRole(a.role) })), active: x.active ?? [], models: x.models ?? {} }]));
    // The turn in progress of each session, rebuilt from the recent events.
    for (const e of state.events) {
      if (!e.session) continue;
      const sess = state.sessions.get(`${e.source}:${e.session}`);
      if (sess) trackLive(sess, e);
    }
    for (const sess of state.sessions.values()) {
      if (sess.turn && !sess.turn.endedAt && !isBusy(sess)) (sess.turn.endedAt = sess.lastAt), (sess.doneAt = sess.lastAt);
      if (sess.turn && !isBusy(sess) && !sess.doneAt) sess.doneAt = sess.lastAt;
    }
    state.milestones = state.events.filter((e) => MILESTONES.includes(e.kind)).map((e) => ({ ...milestoneOf(e), seq: e.seq }));
    boardMilestones();
    state.turns = (s.turns ?? []).map((t) => ({ ...t, seq: ++state.seq }));
    ui.seatSnap = true;
  } finally {
    state.booting = false;
  }
}

// ---------- activity ----------
/** Who ran in a finished turn: [{ role, n }]. */
export const turnRoles = (t) => (t.roles?.length ? t.roles.map((r) => ({ role: canonRole(r), n: t.runs?.[r] ?? 1 })) : [{ role: 'coordinator', n: 1 }]);
/** Who runs in a live turn: one entry per role with its number of instances, the Coordinator when none. */
export function liveTurnRoles(s) {
  if (!s.agents?.length) return [{ role: roleOfMain(s.project), n: 1 }];
  const n = {};
  for (const a of s.agents) n[a.role] = (n[a.role] ?? 0) + 1;
  return Object.entries(n).map(([role, k]) => ({ role, n: k }));
}
/** Who ran in a turn that just ended, from its events. */
export function endedTurnRoles(s) {
  const n = {};
  for (const e of s.turn?.events ?? []) if (e.kind === 'subagent.start' && e.role) n[e.role] = (n[e.role] ?? 0) + 1;
  const list = Object.entries(n).map(([role, k]) => ({ role, n: k }));
  return list.length ? list : [{ role: roleOfMain(s.project), n: 1 }];
}
const roleOfMain = (path) => rolesFor(projectOfPath(path)?.id).find((r) => r.main)?.id ?? 'coordinator';
export const actVisible = (e) => inScope(e.project) && (!e.source || !SRC[e.source] || srcShown(e.source));
/** History shows what had happened when the panel was paused. */
export const upToPause = (x) => !ui.actPaused || (x.seq ?? 0) <= ui.pauseSeq;
export const panelNow = () => (ui.actPaused ? ui.pausedAt : Date.now());
export const inGrace = (s, now = Date.now()) => !isBusy(s, now) && !!s.doneAt && now - s.doneAt < DONE_GRACE_MS;
/** Live: turns in progress, then turns that finished less than DONE_GRACE_MS ago. */
export function liveRows(now = Date.now()) {
  const list = sessions().filter((s) => (isBusy(s, now) || inGrace(s, now)) && actVisible({ project: s.project, source: s.source }));
  const run = list.filter((s) => isBusy(s, now)).sort((a, b) => (b.turn?.startedAt ?? 0) - (a.turn?.startedAt ?? 0));
  return [...run, ...list.filter((s) => !isBusy(s, now)).sort((a, b) => b.doneAt - a.doneAt)];
}
/** History: finished turns from the server, newest first. */
export const historyTurns = () => state.turns.filter((t) => actVisible(t) && upToPause(t)).sort((a, b) => b.endedAt - a.endedAt);
/** A copy of a session that later events do not change. */
const snapSession = (s) => ({ ...s, agents: (s.agents ?? []).map((a) => ({ ...a })), models: structuredClone(s.models ?? {}), turn: s.turn ? { ...s.turn, events: s.turn.events.slice() } : null });
/** Pause: the panel shows what had happened up to now. Later events keep arriving and wait for Resume. */
export function pauseActivity() {
  Object.assign(ui, { actPaused: true, pauseSeq: state.seq, pausedAt: Date.now(), frozenLive: liveRows().map(snapSession) });
}
export function resumeActivity() {
  Object.assign(ui, { actPaused: false, frozenLive: null });
}
export const newSincePause = () => (ui.actPaused ? state.events.filter((e) => e.seq > ui.pauseSeq && e.kind !== 'usage' && actVisible(e)).length : 0);
export function timeBucket(at, now = Date.now()) {
  const s = (now - at) / 1000;
  if (s < 60) return t('dash.time.justNow');
  if (s < 300) return tf('dash.time.minutesAgoLong', { n: Math.floor(s / 60) });
  if (s < 900) return t('dash.time.fiveMinAgo');
  if (s < 1800) return t('dash.time.fifteenMinAgo');
  if (s < 3600) return t('dash.time.thirtyMinAgo');
  if (s < 86400) return tf('dash.time.hoursAgoLong', { n: Math.floor(s / 3600) });
  return tf('dash.time.daysAgoLong', { n: Math.floor(s / 86400) });
}
