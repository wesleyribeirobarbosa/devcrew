// devcrew dashboard. Plain JS, no build step: state comes from /api/state and live updates from /api/stream.

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SRC_COLOR = { claude: 'var(--claude)', cursor: 'var(--cursor)', kiro: 'var(--kiro)', devcrew: 'var(--devcrew)' };
const SRC_NAME = { claude: 'Claude Code', cursor: 'Cursor', kiro: 'Kiro', devcrew: 'dashboard' };
const LIVE_MS = 30 * 60 * 1000;
const MAX_FEED = 400;

const state = {
  projects: [],
  boards: {},
  roles: {},
  defaultRoles: [],
  sessions: new Map(),
  events: [],
  columns: ['backlog', 'todo', 'doing', 'review', 'qa', 'done'],
  current: localStorage.getItem('devcrew.project') || null,
  src: 'all',
  openCard: null,
};

// ---------- API ----------
async function api(method, path) {
  const res = await fetch(path, { method });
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
const rolesFor = (pid) => state.roles[pid] ?? state.defaultRoles;
const roleOf = (pid, idOrName) => rolesFor(pid).find((r) => r.id === idOrName || r.name === idOrName);
const projectOfPath = (path) => state.projects.find((p) => p.path === path);
const roleColor = (id) => {
  const r = rolesFor(state.current).find((x) => x.id === id || x.name === id) ?? state.defaultRoles.find((x) => x.id === id || x.name === id);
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
    s = { key, source: e.source, id: e.session, project: e.project, startedAt: e.at, lastAt: e.at, ended: false, prompts: 0, tools: 0, edits: 0, errors: 0, last: '', prompt: '', busy: false, active: [] };
    state.sessions.set(key, s);
  }
  s.lastAt = Math.max(s.lastAt, e.at);
  s.project ??= e.project;
  if (e.kind !== 'session.end') s.ended = false;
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
  const buttons = state.projects.map(
    (p) =>
      `<button type="button" data-pid="${esc(p.id)}" class="${p.id === state.current ? 'on' : ''} ${p.watched ? 'watched' : ''}" title="${esc(p.path)}${p.watched ? ' (watched: no devcrew team here)' : ''}">${esc(p.name)}</button>`,
  );
  nav.innerHTML = buttons.join('');
}

// ---------- render: team ----------
function roleStatus(role) {
  const p = project();
  const roles = rolesFor(state.current);
  const isTeam = (name) => roles.some((r) => !r.main && (r.id === name || r.name === name));
  for (const s of [...state.sessions.values()].sort((a, b) => b.lastAt - a.lastAt)) {
    if (s.ended || Date.now() - s.lastAt > LIVE_MS) continue;
    if (p && s.project !== p.path) continue;
    const where = SRC_NAME[s.source] ?? s.source;
    if (role.main) {
      // The main agent is "the intern" while a turn runs and no team role is working.
      if (s.busy && !s.active.some(isTeam)) return { busy: true, text: `on it in ${where}: ${s.last || 'working'}` };
    } else if (s.active.includes(role.name) || s.active.includes(role.id)) {
      const card = (state.boards[p?.id]?.cards ?? []).find((c) => c.session === s.key && !['done', 'cancelled'].includes(c.status));
      return { busy: true, text: `working in ${where}${card ? ` on ${card.id}` : ''}` };
    }
  }
  const last = [...state.events].reverse().find((e) => (e.role === role.id || e.role === role.name) && (!p || e.project === p.path));
  return { busy: false, text: last ? `idle · last seen ${ago(last.at)}` : 'idle' };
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
  if (!p) {
    board.innerHTML = '<div class="empty"><h2>Pick a project</h2></div>';
    return;
  }
  if (p.watched) {
    $('#board-meta').textContent = p.path;
    board.innerHTML = `<div class="empty"><h2>Watching only</h2><p>This folder has no devcrew team, so there is no board. The live feed on the right shows what happens here.</p><p>To get the team and the board:</p><pre><code>cd ${esc(p.path)}\ndevcrew init</code></pre></div>`;
    return;
  }
  const data = state.boards[p.id] ?? { cards: [] };
  $('#board-meta').textContent = data.error ? data.error : `${data.cards.length} cards · ${p.path.split(/[\\/]/).slice(-2).join('/')}`;
  $('#board-meta').title = p.path;
  board.innerHTML = state.columns
    .filter((col) => col !== 'cancelled')
    .map((col) => {
      const cards = data.cards
        .filter((c) => c.status === col || (col === 'done' && c.status === 'cancelled'))
        .sort((a, b) => (col === 'done' ? b.updatedAt.localeCompare(a.updatedAt) : 0));
      return `<div class="col" data-col="${col}">
        <div class="col__head">${col}<span>${cards.length}</span></div>
        ${cards
          .map((c) => {
            const color = c.assignee ? roleColor(c.assignee) : null;
            const last = c.history?.at(-1);
            const fresh = last && Date.now() - new Date(last.at).getTime() < 8000;
            return `<div class="card ${c.status === 'cancelled' ? 'cancelled' : ''} ${fresh ? 'moved' : ''}" data-card="${esc(c.id)}" tabindex="0">
              <div class="card__id"><span>${esc(c.id)}</span>${c.status === 'cancelled' ? '<span class="tag tag--cancel">cancelled</span>' : ''}${c.rejections ? `<span class="tag tag--reject" title="QA sent it back ${c.rejections}×">↩ ${c.rejections}</span>` : ''}</div>
              <div class="card__title">${esc(c.title)}</div>
              <div class="card__meta">
                ${c.assignee ? `<span class="chip" style="--c:${esc(color)}">${esc(c.assignee)}</span>` : ''}
                ${c.acceptance?.length ? `<span>☑ ${c.acceptance.length}</span>` : ''}
                ${c.comments?.length ? `<span>${c.comments.length} comment${c.comments.length > 1 ? 's' : ''}</span>` : ''}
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
  const p = project();
  if (p && e.project !== p.path) return false;
  return state.src === 'all' || e.source === state.src;
}

function renderSessions() {
  const p = project();
  const list = [...state.sessions.values()]
    .filter((s) => (!p || s.project === p.path) && (state.src === 'all' || s.source === state.src) && Date.now() - s.lastAt < 6 * 3600 * 1000)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, 8);
  $('#sessions').innerHTML = list
    .map((s) => {
      const live = !s.ended && Date.now() - s.lastAt < LIVE_MS;
      const agents = s.active.length ? ` · ${s.active.join(', ')}` : '';
      return `<div class="session ${live ? 'live' : ''}" style="--c:${SRC_COLOR[s.source]}" title="${esc(s.id)}">
        <i></i><span class="src">${esc(SRC_NAME[s.source] ?? s.source)}</span>
        <span class="what">${esc(s.last || '(no prompt yet)')}${esc(agents)}</span>
        <span class="n">${s.tools} tools · ${ago(s.lastAt)}</span>
      </div>`;
    })
    .join('');
}

function eventHtml(e, fresh) {
  const kind = e.kind.replace('.', '-');
  const okClass = e.kind === 'run.end' ? (e.ok ? ' good' : ' bad') : '';
  const role = e.role ? `<span class="chip" style="--c:${esc(roleColor(e.role))}">${esc(e.role)}</span>` : '';
  const showDetail = e.detail && ['prompt', 'response', 'subagent.stop', 'stop', 'run.end', 'tool.error'].includes(e.kind);
  const proj = !state.current && e.project ? `<span class="ev__kind">${esc(projectOfPath(e.project)?.name ?? e.project.split('/').pop())}</span>` : '';
  return `<li class="ev k-${kind}${okClass}${fresh ? ' fresh' : ''}">
    <time datetime="${new Date(e.at).toISOString()}">${clock(e.at)}</time>
    <div class="ev__line"><span class="ev__src" style="--c:${SRC_COLOR[e.source]}">${esc(e.source === 'devcrew' ? 'run' : e.source)}</span>${role}<span class="ev__kind">${esc(e.kind)}</span>${proj}<span class="ev__title">${esc(e.title)}</span></div>
    ${showDetail && e.detail !== e.title ? `<div class="ev__detail">${esc(e.detail)}</div>` : ''}
  </li>`;
}

function renderFeed() {
  const list = state.events.filter(visibleEvent).slice(-MAX_FEED).reverse();
  $('#feed').innerHTML = list.length ? list.map((e) => eventHtml(e, false)).join('') : '<li class="ev"><span></span><span class="muted">Nothing yet. Start a session in Claude Code, Cursor or Kiro.</span></li>';
}

function pushEvent(e) {
  state.events.push(e);
  if (state.events.length > 3000) state.events.splice(0, 1000);
  applySession(e);
  if (visibleEvent(e)) {
    const feed = $('#feed');
    if (feed.firstElementChild && !feed.firstElementChild.querySelector('time')) feed.innerHTML = '';
    feed.insertAdjacentHTML('afterbegin', eventHtml(e, true));
    while (feed.children.length > MAX_FEED) feed.lastElementChild.remove();
  }
  renderSessions();
  renderTeam();
}

// ---------- drawer ----------
function cardById(id) {
  const p = project();
  return p ? (state.boards[p.id]?.cards ?? []).find((c) => c.id === id) : null;
}

function renderDrawer() {
  const drawer = $('#drawer');
  const card = state.openCard && cardById(state.openCard);
  if (!card) {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    return;
  }
  const p = project();
  const assignee = card.assignee ? roleOf(p.id, card.assignee) : null;
  $('#drawer-body').innerHTML = `
    <div class="row" style="justify-content:space-between">
      <span class="muted" style="font-family:var(--mono)">${esc(card.id)} · ${esc(p.name)} · ${esc(card.status)}</span>
      <button class="btn btn--sm" data-close>Close ✕</button>
    </div>
    <h3>${esc(card.title)}</h3>
    <div class="row">
      ${assignee ? `<span class="chip" style="--c:${esc(assignee.color)}">${esc(assignee.title)}</span>` : '<span class="muted">unassigned</span>'}
      <span class="muted">updated ${ago(new Date(card.updatedAt).getTime())}</span>
      ${card.rejections ? `<span class="tag tag--reject">QA sent it back ${card.rejections}×</span>` : ''}
    </div>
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
  if (!state.projects.some((p) => p.id === state.current)) state.current = state.projects[0]?.id ?? null;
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
    if (pid === state.current) {
      renderBoard();
      renderDrawer();
    }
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
  const t = ev.target.closest('button, .card');
  if (!t) return;
  if (t.dataset.pid) {
    state.current = t.dataset.pid;
    localStorage.setItem('devcrew.project', state.current);
    state.openCard = null;
    renderAll();
  } else if (t.dataset.src) {
    state.src = t.dataset.src;
    document.querySelectorAll('#filters button').forEach((b) => b.classList.toggle('on', b === t));
    renderSessions();
    renderFeed();
  } else if (t.dataset.card) {
    state.openCard = t.dataset.card;
    renderDrawer();
  } else if ('close' in t.dataset) {
    state.openCard = null;
    renderDrawer();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.openCard) {
    state.openCard = null;
    renderDrawer();
  } else if (e.key === 'Enter' && e.target.classList?.contains('card')) {
    state.openCard = e.target.dataset.card;
    renderDrawer();
  }
});

setInterval(() => {
  renderTeam();
  renderSessions();
}, 30_000);

load()
  .then(connect)
  .catch((e) => toast(`Could not reach the devcrew server: ${e.message}`, true));
