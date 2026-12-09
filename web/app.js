// devcrew dashboard. Plain JS, no build step: state comes from /api/state and live updates from /api/stream.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SRC_COLOR = { claude: 'var(--claude)', cursor: 'var(--cursor)', kiro: 'var(--kiro)', codex: 'var(--codex)', antigravity: 'var(--antigravity)', devcrew: 'var(--devcrew)' };
const SRC_NAME = { claude: 'Claude Code', cursor: 'Cursor', kiro: 'Kiro', codex: 'Codex', antigravity: 'Antigravity', devcrew: 'dashboard' };
const LIVE_MS = 30 * 60 * 1000;
const RUNNING_MS = 2 * 60 * 1000;
const PROJECT_COLORS = ['#05f5ff', '#ffb22e', '#b6ff3b', '#ff5fa2', '#4da3ff', '#ff7a45', '#2ee6a6', '#c58bff', '#ffe14d', '#7cf0ff'];
const MAX_FEED = 400;

const state = {
  projects: [],
  boards: {},
  roles: {},
  defaultRoles: [],
  sessions: new Map(),
  events: [],
  columns: ['backlog', 'todo', 'doing', 'review', 'qa', 'done'],
  // null = every project. The dashboard opens on all of them; a click on a project filters.
  current: null,
  limits: {},
  src: 'all',
  openCard: null,
  openEditor: null,
};

// ---------- API ----------
async function api(method, path, body) {
  const res = await fetch(path, body === undefined ? { method } : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function toast(msg, bad = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 3200);
}

// ---------- helpers ----------
const project = () => state.projects.find((p) => p.id === state.current) ?? null;
const projectColor = (pid) => {
  const i = state.projects.findIndex((p) => p.id === pid);
  return i === -1 ? 'var(--muted)' : PROJECT_COLORS[i % PROJECT_COLORS.length];
};
const projectName = (path) => projectOfPath(path)?.name ?? (path ? path.split(/[\\/]/).pop() : '');
const pathColor = (path) => projectColor(projectOfPath(path)?.id);
const projectTag = (path) => (path ? `<span class="ptag" style="--p:${esc(pathColor(path))}">${esc(projectName(path))}</span>` : '');
/** Archived projects stay out of the main view (unless you open one from the archived list). */
const archivedPath = (path) => !!path && state.projects.some((p) => p.archived && p.path === path);
const inScope = (path) => (project() ? path === project().path : !archivedPath(path));
/** Model ids people read: "claude-opus-5-5" → "opus 5.5", "claude-sonnet-5.5" → "sonnet 5.5". */
const modelName = (m) =>
  String(m)
    .replace(/^(qdev::|us\.anthropic\.|anthropic\.)/, '')
    .replace(/^claude-/, '')
    .replace(/-(\d+)-(\d+)(?=$|-\d{8})/, ' $1.$2')
    .replace(/-(\d+)(\.\d+)?$/, ' $1$2')
    .replace(/-\d{8}$/, '');
const modelChips = (models) => models.map((m) => `<span class="mchip" title="${esc(m)}">${esc(modelName(m))}</span>`).join('');
const fmtTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const tokTotal = (t) => (t ? t.input + t.output + t.cacheRead + t.cacheWrite : 0);
/** Tokens spent on a card while it was open, all models together. */
const cardTokens = (c) => Object.values(c.tokens ?? {}).reduce((n, t) => n + tokTotal(t), 0);
/** Editors used in the last 24 hours (in the selected project): only those get a panel and a filter. */
function activeSources() {
  const since = Date.now() - 24 * 3600 * 1000;
  const seen = new Set();
  for (const s of state.sessions.values()) if (s.lastAt >= since && inScope(s.project) && SRC_NAME[s.source] && s.source !== 'devcrew') seen.add(s.source);
  return ['claude', 'cursor', 'kiro', 'codex', 'antigravity'].filter((x) => seen.has(x));
}

function renderFilters() {
  const list = activeSources();
  if (state.src !== 'all' && !list.includes(state.src)) state.src = 'all';
  // One editor in use: nothing to filter.
  const html = list.length > 1 ? ['all', ...list].map((x) => `<button type="button" data-src="${x}" class="${state.src === x ? 'on' : ''}">${x === 'all' ? 'all' : esc(SRC_NAME[x])}</button>`).join('') : '';
  const el = $('#filters');
  if (el.innerHTML !== html) el.innerHTML = html;
}

/** A project with a turn in progress or activity in the last two minutes. */
function running(path) {
  return [...state.sessions.values()].some((s) => s.project === path && !s.ended && (s.busy || s.active.length || Date.now() - s.lastAt < RUNNING_MS) && Date.now() - s.lastAt < LIVE_MS);
}
/** An agent waiting for you to approve something (cleared by whatever happens next in its session). */
const WAIT_MS = 2 * 3600 * 1000;
const isWaiting = (s) => !!s.waiting && !s.ended && Date.now() - (s.waitingAt ?? s.lastAt) < WAIT_MS;
const waitingSessions = () => [...state.sessions.values()].filter(isWaiting).sort((a, b) => (b.waitingAt ?? 0) - (a.waitingAt ?? 0));
const waitingIn = (path) => waitingSessions().some((s) => s.project === path);
const rolesFor = (pid) => state.roles[pid] ?? state.defaultRoles;
/** Old role ids that still mean a current role (the Intern became the Coordinator). */
const ROLE_ALIASES = { intern: 'coordinator' };
const canonRole = (x) => (x ? (ROLE_ALIASES[String(x).toLowerCase()] ?? x) : x);
/** True when an id or agent name (or an old alias of it) is this role. */
const isRole = (r, x) => !!x && (canonRole(r.id) === canonRole(x) || canonRole(r.name) === canonRole(x));
const roleOf = (pid, idOrName) => rolesFor(pid).find((r) => isRole(r, idOrName));
const projectOfPath = (path) => state.projects.find((p) => p.path === path);
const roleColor = (id) => {
  const r = rolesFor(state.current).find((x) => isRole(x, id)) ?? state.defaultRoles.find((x) => isRole(x, id));
  return r?.color ?? 'var(--muted)';
};

function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 50) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

// Mirrors the server's session bookkeeping so live events update the list without refetching.
function applySession(e) {
  if (!e.session) return;
  const key = `${e.source}:${e.session}`;
  let s = state.sessions.get(key);
  if (!s) {
    s = { key, source: e.source, id: e.session, project: e.project, startedAt: e.at, lastAt: e.at, ended: false, prompts: 0, tools: 0, edits: 0, errors: 0, last: '', prompt: '', busy: false, active: [], models: {}, model: null };
    state.sessions.set(key, s);
  }
  s.models ??= {};
  if (e.kind === 'usage' && e.models) {
    s.models = e.models;
    if (e.current) s.model = e.current;
    else s.model ??= Object.entries(e.models).sort((a, b) => b[1].turns - a[1].turns)[0]?.[0] ?? null;
    return;
  }
  const blank = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
  if (e.model) {
    s.models[e.model] ??= blank();
    if (!e.kind.startsWith('subagent.')) s.model = e.model;
  }
  if (e.tokens) {
    const t = (s.models[e.model ?? s.model ?? 'unknown'] ??= blank());
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'turns']) t[k] += e.tokens[k] ?? 0;
  }
  s.lastAt = Math.max(s.lastAt, e.at);
  s.project ??= e.project;
  if (e.kind !== 'session.end') s.ended = false;
  if (e.kind === 'waiting') (s.waiting = e.title), (s.waitingAt = e.at);
  else if (e.kind !== 'other') s.waiting = null;
  if (e.kind === 'prompt') (s.prompts++, (s.last = e.title), (s.busy = true), (s.active = []));
  if (e.kind === 'stop') s.busy = false;
  if (e.kind === 'tool') s.tools++;
  if (e.kind === 'file.edit') (s.tools++, s.edits++);
  if (e.kind === 'tool.error') (s.tools++, s.errors++);
  if (e.kind === 'subagent.start' && e.role) s.active.push(e.role);
  if (e.kind === 'subagent.stop') {
    const i = s.active.indexOf(e.role);
    if (i !== -1) s.active.splice(i, 1);
  }
  if (e.kind === 'session.end') (s.ended = true), (s.busy = false), (s.active = []);
}

// ---------- render: projects ----------
function renderProjects() {
  const nav = $('#projects');
  const shown = state.projects.filter((p) => !p.archived || p.id === state.current);
  const archived = state.projects.filter((p) => p.archived);
  const anyRunning = shown.some((p) => running(p.path));
  const anyWaiting = waitingSessions().length > 0;
  const all = `<span class="pill ${state.current ? '' : 'on'} ${anyRunning ? 'running' : ''} ${anyWaiting ? 'waiting' : ''}"><button type="button" data-pid="" title="Every project">All</button></span>`;
  const pills = shown.map((p) => {
    const run = running(p.path);
    const wait = waitingIn(p.path);
    return `<span class="pill ${p.id === state.current ? 'on' : ''} ${p.watched ? 'watched' : ''} ${p.archived ? 'archived' : ''} ${run ? 'running' : ''} ${wait ? 'waiting' : ''}" style="--p:${projectColor(p.id)}">
      <button type="button" data-pid="${esc(p.id)}" title="${esc(p.path)}${p.watched ? ' (watched: no devcrew team here)' : ''}${p.archived ? ' (archived)' : ''}${wait ? ' · waiting for your approval' : run ? ' · running now' : ''}"><i></i>${esc(p.name)}</button>
      <button type="button" class="pill__more" data-menu="${esc(p.id)}" title="Archive or remove ${esc(p.name)}" aria-label="Options for ${esc(p.name)}">⋯</button>
    </span>`;
  });
  const arch = archived.length ? `<button type="button" class="archived-btn" data-menu="archived" title="Projects you archived">Archived · ${archived.length}</button>` : '';
  nav.innerHTML = all + pills.join('') + arch;
}

// ---------- project menu: archive, restore, remove (the dashboard's own view only) ----------
function openMenu(anchor, id) {
  const menu = $('#menu');
  let html;
  if (id === 'archived') {
    const list = state.projects.filter((p) => p.archived);
    html = `<p class="menu__title">Archived projects</p>
      <p class="menu__hint">Hidden from the main view. They come back on their own when something runs in them.</p>
      ${list
        .map(
          (p) => `<div class="menu__row"><span class="ptag" style="--p:${projectColor(p.id)}">${esc(p.name)}</span>
            <button type="button" data-act="view" data-target="${esc(p.id)}">View</button>
            <button type="button" data-act="restore" data-target="${esc(p.id)}">Restore</button>
            <button type="button" class="danger" data-act="remove" data-target="${esc(p.id)}">Remove</button></div>`,
        )
        .join('')}`;
  } else {
    const p = state.projects.find((x) => x.id === id);
    if (!p) return;
    html = `<p class="menu__title">${esc(p.name)}</p>
      ${
        p.archived
          ? `<button type="button" class="menu__item" data-act="restore" data-target="${esc(p.id)}"><b>Restore</b><span>Show it in the main view again.</span></button>`
          : `<button type="button" class="menu__item" data-act="archive" data-target="${esc(p.id)}"><b>Archive</b><span>Hide it from the main view and keep its history. It comes back when something runs in it.</span></button>`
      }
      <button type="button" class="menu__item danger" data-act="remove" data-target="${esc(p.id)}"><b>Remove from the dashboard</b><span>Delete its events and sessions here. Its code and board stay untouched. It shows up again the next time something runs in it.</span></button>`;
  }
  menu.innerHTML = html;
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${r.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 340))}px`;
  menu.hidden = false;
}
const closeMenu = () => ($('#menu').hidden = true);

async function projectAction(act, pid) {
  const p = state.projects.find((x) => x.id === pid);
  if (!p) return;
  closeMenu();
  if (act === 'view') {
    state.current = pid;
    state.openCard = null;
    return renderAll();
  }
  if (act === 'remove' && !confirm(`Remove "${p.name}" from the dashboard?\n\nIts events and sessions are deleted from the dashboard. Its code and its board stay as they are. It shows up again the next time something runs in it.`)) return;
  try {
    if (act === 'remove') await api('POST', `/api/projects/${pid}/remove`, {});
    else await api('POST', `/api/projects/${pid}/archive`, { archived: act === 'archive' });
    if (state.current === pid && act !== 'restore') state.current = null;
    toast(act === 'remove' ? `${p.name} removed from the dashboard` : act === 'archive' ? `${p.name} archived` : `${p.name} is back`);
    await load();
  } catch (e) {
    toast(`Could not ${act} ${p.name}: ${e.message}`, true);
  }
}

// ---------- render: team ----------
function roleStatus(role) {
  const p = project();
  const roles = rolesFor(state.current);
  const isTeam = (name) => roles.some((r) => !r.main && isRole(r, name));
  for (const s of [...state.sessions.values()].sort((a, b) => b.lastAt - a.lastAt)) {
    if (s.ended || Date.now() - s.lastAt > LIVE_MS) continue;
    if (!inScope(s.project)) continue;
    const where = `${SRC_NAME[s.source] ?? s.source}${p ? '' : ` · ${projectName(s.project)}`}`;
    const pid = projectOfPath(s.project)?.id;
    const card = (state.boards[pid]?.cards ?? []).find((c) => c.session === s.key && !['done', 'cancelled'].includes(c.status));
    const live = s.busy || s.active.length || Date.now() - s.lastAt < RUNNING_MS;
    // While a turn runs, its open card's role is the one at work, even when the editor does not
    // report the subagent while it runs (Kiro reports it only when done).
    const cardRole = live && !s.active.some(isTeam) && card?.assignee && isTeam(card.assignee) ? card.assignee : null;
    if (role.main) {
      // The main agent is "the Coordinator" while a turn runs and no team role is working.
      if (s.busy && !s.active.some(isTeam) && !cardRole) return { busy: true, text: `on it in ${where}: ${s.last || 'working'}` };
    } else if (s.active.some((a) => isRole(role, a)) || isRole(role, cardRole)) {
      return { busy: true, text: `working in ${where}${card ? ` on ${card.id}` : ''}` };
    }
  }
  // Cards waiting with this role, so the tile matches the board.
  const mine = state.projects
    .filter((x) => inScope(x.path))
    .flatMap((x) => state.boards[x.id]?.cards ?? [])
    .filter((c) => isRole(role, c.assignee) && !['done', 'cancelled'].includes(c.status));
  const holding = mine.length ? ` · has ${mine.length === 1 ? mine[0].id : `${mine.length} cards`}` : '';
  const last = [...state.events].reverse().find((e) => isRole(role, e.role) && inScope(e.project));
  return { busy: false, text: `idle${holding}${last ? ` · last seen ${ago(last.at)}` : ''}` };
}

function renderTeam() {
  const roles = rolesFor(state.current);
  $('#team').innerHTML = roles
    .map((r) => {
      const st = roleStatus(r);
      return `<article class="role ${st.busy ? 'busy' : ''}" style="--c:${esc(r.color)}" title="${esc(r.description)}">
        <div class="role__badge">${esc(r.short)}</div>
        <div class="role__title">${esc(r.title)} <span class="muted">· ${esc(r.name)}</span></div>
        <div class="role__status">${esc(st.text)}</div>
      </article>`;
    })
    .join('');
}

// ---------- render: board ----------
function renderBoard() {
  const board = $('#board');
  const p = project();
  if (!state.projects.length) {
    board.innerHTML = $('#empty').innerHTML;
    $('#board-meta').textContent = '';
    return;
  }
  if (p?.watched) {
    $('#board-meta').textContent = p.path;
    board.innerHTML = `<div class="empty"><h2>Watching only</h2><p>This folder has no devcrew team, so there is no board. The live feed on the right shows what happens here.</p><p>To get the team and the board:</p><pre><code>cd ${esc(p.path)}\ndevcrew init</code></pre></div>`;
    return;
  }
  const shown = p ? [p] : state.projects.filter((x) => !x.watched && !x.archived);
  const cards = shown.flatMap((x) => (state.boards[x.id]?.cards ?? []).map((c) => ({ ...c, pid: x.id, key: `${x.id}/${c.id}` })));
  const errors = shown.map((x) => state.boards[x.id]?.error).filter(Boolean);
  const data = { cards };
  $('#board-meta').textContent = errors.length ? errors.join(' · ') : p ? `${cards.length} cards · ${p.path.split(/[\\/]/).slice(-2).join('/')}` : `${cards.length} cards · ${shown.length} projects`;
  $('#board-meta').title = p ? p.path : shown.map((x) => x.path).join('\n');
  board.innerHTML = state.columns
    .filter((col) => col !== 'cancelled')
    .map((col) => {
      const cards = data.cards
        .filter((c) => c.status === col || (col === 'done' && c.status === 'cancelled'))
        .sort((a, b) => (col === 'done' ? b.updatedAt.localeCompare(a.updatedAt) : a.createdAt?.localeCompare?.(b.createdAt) ?? 0));
      return `<div class="col" data-col="${col}">
        <div class="col__head">${col}<span>${cards.length}</span></div>
        ${cards
          .map((c) => {
            const color = c.assignee ? roleColor(c.assignee) : null;
            const last = c.history?.at(-1);
            const fresh = last && Date.now() - new Date(last.at).getTime() < 8000;
            const pr = state.projects.find((x) => x.id === c.pid);
            return `<div class="card ${c.status === 'cancelled' ? 'cancelled' : ''} ${fresh ? 'moved' : ''}" data-card="${esc(c.key)}" tabindex="0" style="--p:${projectColor(c.pid)}">
              <div class="card__id"><span class="card__ref">${p ? '' : `<span class="ptag" style="--p:${projectColor(c.pid)}">${esc(pr?.name ?? c.pid)}</span>`}<span>${esc(c.id)}</span></span>${c.status === 'cancelled' ? '<span class="tag tag--cancel">cancelled</span>' : ''}${c.rejections ? `<span class="tag tag--reject" title="QA sent it back ${c.rejections}×">↩ ${c.rejections}</span>` : ''}</div>
              <div class="card__title">${esc(c.title)}</div>
              <div class="card__meta">
                ${c.assignee ? `<span class="chip" style="--c:${esc(color)}">${esc(canonRole(c.assignee))}</span>` : ''}
                ${c.acceptance?.length ? `<span>☑ ${c.acceptance.length}</span>` : ''}
                ${c.comments?.length ? `<span>${c.comments.length} comment${c.comments.length > 1 ? 's' : ''}</span>` : ''}
                ${cardTokens(c) ? `<span class="card__tok" title="Tokens spent on this card so far (every role)">⚡ ${fmtTokens(cardTokens(c))}</span>` : ''}
                ${modelChips(Object.keys(state.sessions.get(c.session)?.models ?? {}))}
              </div>
            </div>`;
          })
          .join('')}
      </div>`;
    })
    .join('');
}

// ---------- render: sessions + feed ----------
function visibleEvent(e) {
  if (e.kind === 'usage') return false;
  if (!inScope(e.project)) return false;
  return state.src === 'all' || e.source === state.src;
}

function renderSessions() {
  renderFilters();
  const p = project();
  const list = [...state.sessions.values()]
    .filter((s) => inScope(s.project) && (state.src === 'all' || s.source === state.src) && Date.now() - s.lastAt < 6 * 3600 * 1000)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, 8);
  // Every agent waiting for you, in any project and editor: you have to go and answer it.
  const waiting = waitingSessions();
  $('#waiting').innerHTML = waiting
    .map(
      (s) => `<div class="waiting-row" style="--c:${SRC_COLOR[s.source]}" title="${esc(s.waiting)}">
        <b>⚠ Waiting for you</b><span class="src">${esc(SRC_NAME[s.source] ?? s.source)}</span>${projectTag(s.project)}
        <span class="what">${esc(String(s.waiting).replace(/^Waiting for approval: /, ''))}</span><span class="n">${ago(s.waitingAt ?? s.lastAt)}</span>
      </div>`,
    )
    .join('');
  document.title = waiting.length ? `⚠ ${waiting.length} waiting · devcrew` : 'devcrew';
  $('#sessions').innerHTML = list
    .map((s) => {
      const live = !s.ended && Date.now() - s.lastAt < LIVE_MS;
      const agents = s.active.length ? ` · ${s.active.join(', ')}` : '';
      const models = Object.entries(s.models ?? {}).sort((a, b) => (b[0] === s.model) - (a[0] === s.model) || tokTotal(b[1]) - tokTotal(a[1]));
      const used = models.reduce((n, [, t]) => n + tokTotal(t), 0);
      const busy = s.busy || s.active.length;
      return `<div class="session ${live ? 'live' : ''} ${busy && live ? 'busy' : ''} ${isWaiting(s) ? 'waiting' : ''}" style="--c:${SRC_COLOR[s.source]}" title="${esc(s.id)}${models.length ? `\n${models.map(([m, t]) => `${m}: ${fmtTokens(tokTotal(t))} tokens`).join('\n')}` : ''}">
        <i></i><span class="src">${esc(SRC_NAME[s.source] ?? s.source)}</span>
        ${p ? '' : projectTag(s.project)}
        <span class="what">${esc(s.last || '(no prompt yet)')}${esc(agents)}</span>
        <span class="n">${s.tools} tools${used ? ` · ${fmtTokens(used)} tok` : ''} · ${ago(s.lastAt)}</span>
        ${models.length ? `<span class="models">${modelChips(models.map(([m]) => m))}</span>` : ''}
      </div>`;
    })
    .join('');
}

function eventHtml(e, fresh) {
  const kind = e.kind.replace('.', '-');
  const okClass = e.kind === 'run.end' ? (e.ok ? ' good' : ' bad') : '';
  const role = e.role ? `<span class="chip" style="--c:${esc(roleColor(e.role))}">${esc(canonRole(e.role))}</span>` : '';
  const showDetail = e.detail && ['prompt', 'response', 'subagent.stop', 'stop', 'run.end', 'tool.error'].includes(e.kind);
  const proj = !state.current && e.project ? projectTag(e.project) : '';
  const model = e.model && ['session.start', 'subagent.start', 'subagent.stop', 'response', 'prompt'].includes(e.kind) ? modelChips([e.model]) : '';
  return `<li class="ev k-${kind}${okClass}${fresh ? ' fresh' : ''}">
    <time datetime="${new Date(e.at).toISOString()}">${clock(e.at)}</time>
    <div class="ev__line"><span class="ev__src" style="--c:${SRC_COLOR[e.source]}">${esc(e.source === 'devcrew' ? 'run' : e.source)}</span>${role}<span class="ev__kind">${esc(e.kind)}</span>${proj}${model}<span class="ev__title">${esc(e.title)}</span></div>
    ${showDetail && e.detail !== e.title ? `<div class="ev__detail">${esc(e.detail)}</div>` : ''}
  </li>`;
}

function renderFeed() {
  const list = state.events.filter(visibleEvent).slice(-MAX_FEED).reverse();
  $('#feed').innerHTML = list.length ? list.map((e) => eventHtml(e, false)).join('') : '<li class="ev"><span></span><span class="muted">Nothing yet. Start a session in one of your editors.</span></li>';
}

function pushEvent(e) {
  state.events.push(e);
  if (state.events.length > 3000) state.events.splice(0, 1000);
  const wasWaiting = !!state.sessions.get(`${e.source}:${e.session}`)?.waiting;
  applySession(e);
  // Waiting for approval starts or ends: the project, the editor bar and the feed light up or calm down.
  if (wasWaiting !== !!state.sessions.get(`${e.source}:${e.session}`)?.waiting) (renderProjects(), renderUsage());
  if (visibleEvent(e)) {
    const feed = $('#feed');
    if (feed.firstElementChild && !feed.firstElementChild.querySelector('time')) feed.innerHTML = '';
    feed.insertAdjacentHTML('afterbegin', eventHtml(e, true));
    while (feed.children.length > MAX_FEED) feed.lastElementChild.remove();
  }
  renderSessions();
  renderTeam();
  // A new editor in use gets its panel right away.
  if (e.kind === 'usage' || e.model || e.tokens || activeSources().join() !== $('#usage').dataset.src) renderUsage();
  if (e.kind === 'prompt' || e.kind === 'stop' || e.kind === 'session.end' || e.kind.startsWith('subagent.')) renderProjects();
}

// ---------- usage: plan limits per editor, models and tokens ----------
function meterHtml(m) {
  const pct = Math.max(0, Math.min(100, m.percent));
  const level = pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : '';
  const amount = m.limit ? `${Math.round(m.used).toLocaleString()} / ${Math.round(m.limit).toLocaleString()} ${esc(m.unit ?? '')}` : '';
  const reset = m.resetsAt ? `resets ${new Date(m.resetsAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '';
  return `<div class="meter ${level}">
    <div class="meter__top"><span>${esc(m.label)}</span><b>${pct.toFixed(pct < 10 ? 1 : 0)}%</b></div>
    <div class="meter__bar"><i style="width:${pct}%"></i></div>
    <div class="meter__sub">${[amount, reset].filter(Boolean).join(' · ')}</div>
  </div>`;
}

/** Sessions, models and tokens one editor had in the last 24 hours (in the selected project). */
function editorUsage(src) {
  const since = Date.now() - 24 * 3600 * 1000;
  const models = {};
  let sessions = 0;
  let current = null;
  let live = false;
  for (const s of [...state.sessions.values()].sort((a, b) => b.lastAt - a.lastAt)) {
    if (s.source !== src || s.lastAt < since || !inScope(s.project)) continue;
    sessions++;
    current ??= s.model;
    if (!s.ended && (s.busy || s.active.length || Date.now() - s.lastAt < RUNNING_MS)) live = true;
    for (const [m, t] of Object.entries(s.models ?? {})) {
      const acc = (models[m] ??= { tokens: 0, sessions: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      acc.tokens += tokTotal(t);
      for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) acc[k] += t[k] ?? 0;
      acc.sessions++;
    }
  }
  return { sessions, live, current, models: Object.entries(models).sort((a, b) => b[1].tokens - a[1].tokens) };
}

const SHORT = { '5-hour window': '5h', Week: 'week', Credits: 'credits', '30 days': '30d' };

/** Plan numbers older than this may be behind: the real usage can be higher. */
const STALE_MS = 30 * 60 * 1000;
const isStale = (lim) => !!lim.updatedAt && !!lim.meters?.length && Date.now() - lim.updatedAt > STALE_MS;

/** Why the numbers may be behind, in plain words. */
function staleText(lim) {
  const when = `Last updated ${ago(lim.updatedAt)}, so the real usage may be higher.`;
  if (lim.source === 'app')
    return `${when} The Claude desktop app saves plan usage only when it opens, when a limit is reached and when the 5-hour window resets. Its Code tab does not run the status line, so devcrew cannot follow it live; the app's own usage panel has the current numbers.`;
  if (lim.source === 'rollout') return `${when} Codex writes plan usage to its session files while it works, so devcrew only sees it after a Codex turn.`;
  if (lim.source === 'statusline') return `${when} Claude Code sends it with its status line, which runs only while a terminal session is open.`;
  return when;
}

/** One line per editor in use: is it running, which model, how much of the plan is used. Details on click. */
function renderUsage() {
  const list = activeSources();
  $('#usage').dataset.src = list.join();
  $('#usage').innerHTML = list
    .map((src) => {
      const lim = state.limits?.[src] ?? { meters: [] };
      const u = editorUsage(src);
      const model = u.current ?? lim.model;
      const stale = isStale(lim);
      const wait = waitingSessions().some((s) => s.source === src);
      const meters = (lim.meters ?? [])
        .map((m) => {
          const pct = Math.max(0, Math.min(100, m.percent));
          return `<span class="mini ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}" title="${esc(m.label)}"><span>${esc(SHORT[m.label] ?? m.label)}</span><span class="mini__bar"><i style="width:${pct}%"></i></span><b>${Math.round(pct)}%</b></span>`;
        })
        .join('');
      const asOf = stale ? `<span class="stale-tag">⚠ ${esc(ago(lim.updatedAt))}</span>` : '';
      return `<button type="button" class="usage ${u.live ? 'live' : ''} ${stale ? 'stale' : ''} ${wait ? 'waiting' : ''} ${state.openEditor === src ? 'on' : ''}" data-editor="${src}" style="--c:${SRC_COLOR[src]}" title="${wait ? 'Waiting for your approval · ' : u.live ? 'In use now · ' : ''}${stale ? esc(staleText(lim)) + ' · ' : ''}Click for details">
        <span class="usage__name"><i></i>${esc(SRC_NAME[src])}${wait ? ' <span class="wait-tag">⚠ approve</span>' : ''}</span>
        ${model ? modelChips([model]) : ''}
        <span class="usage__meters">${meters || '<span class="muted">no plan data</span>'}${asOf}</span>
      </button>`;
    })
    .join('');
  if (state.openEditor) renderDrawer();
}

function editorDrawerHtml(src) {
  const lim = state.limits?.[src] ?? { meters: [] };
  const u = editorUsage(src);
  const asOf = lim.updatedAt ? `updated ${ago(lim.updatedAt)}` : '';
  return `
    <div class="row" style="justify-content:space-between">
      <span class="muted" style="font-family:var(--mono)">${u.live ? 'in use now' : 'idle'}${asOf ? ` · ${esc(asOf)}` : ''}</span>
      <button class="btn btn--sm" data-close>Close ✕</button>
    </div>
    <h3 style="color:${SRC_COLOR[src]}">${esc(SRC_NAME[src])}</h3>
    ${isStale(lim) ? `<p class="stale-note">⚠ ${esc(staleText(lim))}</p>` : ''}
    <div class="editor-meters ${isStale(lim) ? 'stale' : ''}">${lim.meters?.length ? lim.meters.map(meterHtml).join('') : ''}</div>
    ${lim.note ? `<p class="usage__note">${esc(lim.note)}</p>` : ''}
    <div class="usage__models">
      <h2 style="margin-bottom:6px">Models · last 24 h${state.current ? ` · ${esc(project()?.name)}` : ''}</h2>
      ${
        u.models.length
          ? u.models.map(([m, a]) => `<div class="usage__row" title="${esc(m)}">${modelChips([m])}<span>${a.tokens ? `${fmtTokens(a.tokens)} tokens · ` : ''}${a.sessions} session${a.sessions > 1 ? 's' : ''}</span></div>${a.tokens ? `<div class="usage__sub">input ${fmtTokens(a.input)} · output ${fmtTokens(a.output)} · cache read ${fmtTokens(a.cacheRead)} · cache write ${fmtTokens(a.cacheWrite)}</div>` : ''}`).join('')
          : `<div class="usage__row muted">${u.sessions ? `${u.sessions} session${u.sessions > 1 ? 's' : ''}, model not reported yet` : 'no sessions'}</div>`
      }
    </div>`;
}

/** Tokens spent on a card while it was open: the total, then each model. */
function cardTokensHtml(card) {
  const total = cardTokens(card);
  if (!total) return '';
  const all = Object.values(card.tokens).reduce((a, t) => {
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite']) a[k] += t[k] ?? 0;
    return a;
  }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const models = Object.entries(card.tokens).sort((a, b) => tokTotal(b[1]) - tokTotal(a[1]));
  return `<div class="card-tokens">
    <h2 style="margin-bottom:6px">Tokens on this card · ${fmtTokens(total)}</h2>
    <div class="usage__sub">input ${fmtTokens(all.input)} · output ${fmtTokens(all.output)} · cache read ${fmtTokens(all.cacheRead)} · cache write ${fmtTokens(all.cacheWrite)}</div>
    ${models.length > 1 ? models.map(([m, t]) => `<div class="usage__row" title="${esc(m)}">${modelChips([m])}<span>${fmtTokens(tokTotal(t))} tokens</span></div>`).join('') : models.length ? `<div class="usage__row">${modelChips([models[0][0]])}</div>` : ''}
    <div class="usage__sub">Counted while the card is open, for every role: PO, Tech Lead, Developer and QA.</div>
  </div>`;
}

/** Models (with tokens) and roles in each column the card went through, in column order. */
function cardStagesHtml(card, pid) {
  const stages = card.stages ?? {};
  const visited = new Set([...(card.history ?? []).map((h) => h.to), ...Object.keys(stages)]);
  const cols = ['backlog', 'todo', 'doing', 'review', 'qa'].filter((c) => visited.has(c));
  if (!cols.length) return '';
  const rows = cols.map((col) => {
    const st = stages[col] ?? {};
    const roles = (st.roles ?? []).map((id) => {
      const r = roleOf(pid, id);
      return `<b style="color:${esc(r?.color ?? 'var(--muted)')}">${esc(r?.title ?? id)}</b>`;
    });
    const models = Object.entries(st.models ?? {}).sort((a, b) => tokTotal(b[1]) - tokTotal(a[1]));
    const used = models.length
      ? models.map(([m, t]) => `${modelChips([m])}${tokTotal(t) ? ` <span>${fmtTokens(tokTotal(t))}</span>` : ''}`).join(' ')
      : '<span class="muted">no model reported</span>';
    return `<div class="usage__row"><span><span class="st st--${esc(col)}">${esc(col)}</span>${roles.length ? ` · ${roles.join(', ')}` : ''}</span><span>${used}</span></div>`;
  });
  return `<div class="card-tokens">
    <h2 style="margin-bottom:6px">Models per stage</h2>
    ${rows.join('')}
  </div>`;
}

// ---------- drawer ----------
/** Cards are keyed "<project id>/<card id>": two projects can both have a C-001. */
function cardById(key) {
  const [pid, id] = String(key).split('/');
  const card = (state.boards[pid]?.cards ?? []).find((c) => c.id === id);
  return card ? { ...card, pid } : null;
}

function renderDrawer() {
  const drawer = $('#drawer');
  if (state.openEditor) {
    $('#drawer-body').innerHTML = editorDrawerHtml(state.openEditor);
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    return;
  }
  const card = state.openCard && cardById(state.openCard);
  if (!card) {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    return;
  }
  const p = state.projects.find((x) => x.id === card.pid);
  const session = state.sessions.get(card.session);
  const models = Object.entries(session?.models ?? {});
  const assignee = card.assignee ? roleOf(p.id, card.assignee) : null;
  $('#drawer-body').innerHTML = `
    <div class="row" style="justify-content:space-between">
      <span class="muted" style="font-family:var(--mono)"><span class="ptag" style="--p:${projectColor(card.pid)}">${esc(p?.name)}</span> ${esc(card.id)} · ${esc(card.status)}</span>
      <button class="btn btn--sm" data-close>Close ✕</button>
    </div>
    <h3>${esc(card.title)}</h3>
    <div class="row">
      ${assignee ? `<span class="chip" style="--c:${esc(assignee.color)}">${esc(assignee.title)}</span>` : '<span class="muted">unassigned</span>'}
      <span class="muted">updated ${ago(new Date(card.updatedAt).getTime())}</span>
      ${card.rejections ? `<span class="tag tag--reject">QA sent it back ${card.rejections}×</span>` : ''}
    </div>
    ${
      models.length
        ? `<div class="row"><span class="muted">${esc(SRC_NAME[session.source] ?? session.source)} models:</span>${models.map(([m, t]) => `${modelChips([m])}<span class="muted">${tokTotal(t) ? fmtTokens(tokTotal(t)) + ' tok' : ''}</span>`).join('')}</div>`
        : ''
    }
    ${cardTokensHtml(card)}
    ${cardStagesHtml(card, card.pid)}
    ${card.description ? `<p class="prose">${esc(card.description)}</p>` : ''}
    ${
      card.acceptance?.length
        ? `<div><h2 style="margin-bottom:8px">Acceptance criteria</h2><ul class="criteria">${card.acceptance.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>`
        : ''
    }
    ${
      card.history?.length
        ? `<div><h2 style="margin-bottom:8px">History</h2><ol class="history">${[...card.history]
            .reverse()
            .map((h) => {
              const r = roleOf(p.id, h.by);
              return `<li><span class="st st--${esc(h.to)}">${esc(h.to)}</span><span>${h.from ? `from ${esc(h.from)} · ` : 'created · '}<b style="color:${esc(r?.color ?? 'var(--muted)')}">${esc(r?.title ?? (h.by === 'devcrew' ? 'auto' : h.by))}</b>${h.note ? ` · ${esc(h.note)}` : ''}</span><time>${esc(ago(new Date(h.at).getTime()))}</time></li>`;
            })
            .join('')}</ol></div>`
        : ''
    }
    <div>
      <h2 style="margin-bottom:8px">Comments</h2>
      <div class="comments">${commentsHtml(card, p.id)}</div>
    </div>
    <p class="muted" style="font-size:12px">The board moves on its own as roles start and finish in your editors. devcrew only watches.</p>`;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
}

function commentsHtml(card, pid) {
  if (!card.comments?.length) return '<p class="muted">No comments yet.</p>';
  return [...card.comments]
    .reverse()
    .map((c) => {
      const r = roleOf(pid, c.author);
      return `<article class="comment"><header><b style="color:${esc(r?.color ?? 'var(--text)')}">${esc(r?.title ?? c.author)}</b><span>${esc(new Date(c.at).toLocaleString())}</span></header><p>${esc(c.text)}</p></article>`;
    })
    .join('');
}

// ---------- everything ----------
function renderAll() {
  renderProjects();
  renderTeam();
  renderUsage();
  renderBoard();
  renderSessions();
  renderFeed();
  renderDrawer();
}

async function load() {
  const s = await api('GET', '/api/state');
  state.projects = s.projects;
  state.boards = s.boards;
  state.roles = s.roles;
  state.defaultRoles = s.defaultRoles;
  state.columns = s.columns;
  state.events = s.events;
  state.sessions = new Map(s.sessions.map((x) => [x.key, x]));
  state.limits = s.limits ?? {};
  if (!state.projects.some((p) => p.id === state.current)) state.current = null;
  renderAll();
}

function connect() {
  const conn = $('#conn');
  const es = new EventSource('/api/stream');
  es.onopen = () => {
    conn.className = 'conn live';
    conn.lastChild.textContent = 'live';
  };
  es.onerror = () => {
    conn.className = 'conn down';
    conn.lastChild.textContent = 'offline';
  };
  es.addEventListener('crew', (m) => pushEvent(JSON.parse(m.data)));
  es.addEventListener('board', (m) => {
    const { project: pid, board } = JSON.parse(m.data);
    state.boards[pid] = board;
    if (!state.current || pid === state.current) {
      renderBoard();
      renderDrawer();
    }
  });
  es.addEventListener('limits', (m) => {
    state.limits = JSON.parse(m.data);
    renderUsage();
  });
  es.addEventListener('projects', () => load().catch(() => {}));
  // A reconnect after the server restarts: take a fresh snapshot.
  let first = true;
  es.addEventListener('open', () => {
    if (!first) load().catch(() => {});
    first = false;
  });
}

// ---------- interactions (navigation only: the dashboard never changes anything) ----------
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('#menu, [data-menu]')) closeMenu();
  const t = ev.target.closest('button, .card');
  if (t?.dataset.menu) {
    const menu = $('#menu');
    if (!menu.hidden && menu.dataset.for === t.dataset.menu) return closeMenu();
    menu.dataset.for = t.dataset.menu;
    return openMenu(t, t.dataset.menu);
  }
  if (t?.dataset.act) return void projectAction(t.dataset.act, t.dataset.target);
  if (t?.dataset.editor) {
    state.openEditor = state.openEditor === t.dataset.editor ? null : t.dataset.editor;
    state.openCard = null;
    renderUsage();
    renderDrawer();
    return;
  }
  if (!t) return;
  if ('pid' in t.dataset) {
    // A click on the selected project goes back to all of them.
    state.current = t.dataset.pid && t.dataset.pid !== state.current ? t.dataset.pid : null;
    state.openCard = null;
    renderAll();
  } else if (t.dataset.src) {
    state.src = t.dataset.src;
    renderFilters();
    renderSessions();
    renderFeed();
  } else if (t.dataset.card) {
    state.openCard = t.dataset.card;
    state.openEditor = null;
    renderDrawer();
  } else if ('close' in t.dataset) {
    state.openCard = null;
    state.openEditor = null;
    renderUsage();
    renderDrawer();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
  if (e.key === 'Escape' && (state.openCard || state.openEditor)) {
    state.openCard = null;
    state.openEditor = null;
    renderUsage();
    renderDrawer();
  } else if (e.key === 'Enter' && e.target.classList?.contains('card')) {
    state.openCard = e.target.dataset.card;
    renderDrawer();
  }
});

setInterval(() => {
  renderProjects();
  renderUsage();
  renderTeam();
  renderSessions();
}, 15_000);

load()
  .then(connect)
  .catch((e) => toast(`Could not reach the devcrew server: ${e.message}`, true));
