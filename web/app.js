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
  runs: [],
  approvals: [],
  columns: ['backlog', 'todo', 'doing', 'review', 'qa', 'done'],
  current: localStorage.getItem('devcrew.project') || null,
  src: 'all',
  openCard: null,
  adding: null,
};

// ---------- API ----------
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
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

const guard = (fn) => async (...a) => {
  try {
    await fn(...a);
  } catch (e) {
    toast(e.message, true);
  }
};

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
    s = { key, source: e.source, id: e.session, project: e.project, startedAt: e.at, lastAt: e.at, ended: false, prompts: 0, tools: 0, edits: 0, errors: 0, last: '', active: [] };
    state.sessions.set(key, s);
  }
  s.lastAt = Math.max(s.lastAt, e.at);
  s.project ??= e.project;
  if (e.kind !== 'session.end') s.ended = false;
  if (e.kind === 'prompt') (s.prompts++, (s.last = e.title));
  if (e.kind === 'tool') s.tools++;
  if (e.kind === 'file.edit') (s.tools++, s.edits++);
  if (e.kind === 'tool.error') (s.tools++, s.errors++);
  if (e.kind === 'subagent.start' && e.role) s.active.push(e.role);
  if (e.kind === 'subagent.stop') {
    const i = s.active.indexOf(e.role);
    if (i !== -1) s.active.splice(i, 1);
  }
  if (e.kind === 'session.end') (s.ended = true), (s.active = []);
}

// ---------- render: projects ----------
function renderProjects() {
  const nav = $('#projects');
  const buttons = state.projects.map(
    (p) => `<button type="button" data-pid="${esc(p.id)}" class="${p.id === state.current ? 'on' : ''}" title="${esc(p.path)}">${esc(p.name)}</button>`,
  );
  nav.innerHTML = buttons.join('');
}

// ---------- render: team ----------
function roleStatus(role) {
  const p = project();
  const run = state.runs.find((r) => r.status === 'running' && r.role === role.id && (!p || r.project === p.path));
  if (run) return { busy: true, text: run.card ? `running ${run.card} from the dashboard` : 'running a request from the dashboard' };
  for (const s of [...state.sessions.values()].sort((a, b) => b.lastAt - a.lastAt)) {
    if (s.ended || Date.now() - s.lastAt > LIVE_MS) continue;
    if (p && s.project !== p.path) continue;
    if (s.active.includes(role.name) || s.active.includes(role.id)) return { busy: true, text: `working in ${SRC_NAME[s.source] ?? s.source}` };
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

// ---------- render: approvals ----------
function renderApprovals() {
  $('#approvals').innerHTML = state.approvals
    .map((a) => {
      const p = projectOfPath(a.project);
      const input = a.tool === 'Bash' ? a.input?.command : JSON.stringify(a.input, null, 1);
      return `<div class="approval">
        <div class="who">${esc(roleOf(p?.id, a.role)?.title ?? a.role)}<br><span class="muted">${esc(p?.name ?? '')}</span></div>
        <div><div class="muted">wants to run <b>${esc(a.tool)}</b></div><code>${esc(String(input ?? '').slice(0, 2000))}</code></div>
        <div class="row"><button class="btn btn--sm" data-deny="${esc(a.id)}">Deny</button><button class="btn btn--sm btn--primary" data-allow="${esc(a.id)}">Allow</button></div>
      </div>`;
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
  const data = state.boards[p.id] ?? { cards: [] };
  $('#board-meta').textContent = data.error ? data.error : `${data.cards.length} cards · ${p.path.split(/[\\/]/).slice(-2).join('/')}`;
  $('#board-meta').title = p.path;
  const running = new Set(state.runs.filter((r) => r.status === 'running' && r.project === p.path).map((r) => r.card));
  board.innerHTML = state.columns
    .map((col) => {
      const cards = data.cards.filter((c) => c.status === col);
      const adding = state.adding === col;
      return `<div class="col" data-col="${col}">
        <div class="col__head">${col}<span>${cards.length}</span></div>
        ${cards
          .map((c) => {
            const color = c.assignee ? roleColor(c.assignee) : null;
            return `<div class="card ${running.has(c.id) ? 'running' : ''}" draggable="true" data-card="${esc(c.id)}">
              <div class="card__id"><span>${esc(c.id)}</span>${running.has(c.id) ? '<span style="color:var(--cyan)">● running</span>' : ''}</div>
              <div class="card__title">${esc(c.title)}</div>
              <div class="card__meta">
                ${c.assignee ? `<span class="chip" style="--c:${esc(color)}">${esc(c.assignee)}</span>` : ''}
                ${c.acceptance?.length ? `<span>☑ ${c.acceptance.length}</span>` : ''}
                ${c.comments?.length ? `<span>${c.comments.length} comment${c.comments.length > 1 ? 's' : ''}</span>` : ''}
              </div>
            </div>`;
          })
          .join('')}
        ${
          adding
            ? `<form class="new-card" data-new="${col}"><input name="title" placeholder="Card title" autocomplete="off" required /><div class="row"><button class="btn btn--sm btn--primary">Add</button><button class="btn btn--sm" type="button" data-cancel-add>Cancel</button></div></form>`
            : `<button class="col__add" type="button" data-add="${col}">+ card</button>`
        }
      </div>`;
    })
    .join('');
  if (state.adding) $(`[data-new="${state.adding}"] input`)?.focus();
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
  const roles = rolesFor(p.id);
  const runs = state.runs.filter((r) => r.project === p.path && r.card === card.id);
  const running = runs.find((r) => r.status === 'running');
  const active = document.activeElement && drawer.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (active && drawer.dataset.card === card.id) {
    // Someone is typing: only refresh the parts that are not form fields.
    $('#drawer-runs').innerHTML = runsHtml(runs);
    $('#drawer-comments').innerHTML = commentsHtml(card, p.id);
    return;
  }
  drawer.dataset.card = card.id;
  $('#drawer-body').innerHTML = `
    <div class="row" style="justify-content:space-between">
      <span class="muted" style="font-family:var(--mono)">${esc(card.id)} · ${esc(p.name)}</span>
      <button class="btn btn--sm" data-close>Close ✕</button>
    </div>
    <form id="card-form" class="comments">
      <label>Title <input name="title" value="${esc(card.title)}" required /></label>
      <label>Description <textarea name="description" rows="5">${esc(card.description)}</textarea></label>
      <label>Acceptance criteria (one per line) <textarea name="acceptance" rows="4">${esc((card.acceptance ?? []).join('\n'))}</textarea></label>
      <div class="row">
        <label style="flex:1">Column <select name="status">${state.columns.map((c) => `<option ${c === card.status ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        <label style="flex:1">Assignee <select name="assignee"><option value="">nobody</option>${roles.map((r) => `<option value="${esc(r.id)}" ${r.id === card.assignee ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}</select></label>
      </div>
      <div class="row row--end"><button class="btn btn--sm btn--danger" type="button" data-delete>Delete</button><button class="btn btn--sm btn--primary">Save</button></div>
    </form>
    <div>
      <h2 style="margin-bottom:8px">Run with the Agent SDK</h2>
      <div class="runbar">
        ${roles.map((r) => `<button class="btn btn--sm" style="--c:${esc(r.color)}" data-run="${esc(r.id)}" ${running ? 'disabled' : ''}>${esc(r.short)} · ${esc(r.title)}</button>`).join('')}
        <button class="btn btn--sm btn--primary" data-pipeline ${running ? 'disabled' : ''}>Whole flow ▶</button>
      </div>
      <div id="drawer-runs" class="comments" style="margin-top:10px">${runsHtml(runs)}</div>
    </div>
    <div>
      <h2 style="margin-bottom:8px">Comments</h2>
      <div id="drawer-comments" class="comments">${commentsHtml(card, p.id)}</div>
      <form id="comment-form" class="comments" style="margin-top:10px">
        <textarea name="text" rows="3" placeholder="Add a comment for the team" required></textarea>
        <div class="row row--end"><button class="btn btn--sm">Comment</button></div>
      </form>
    </div>`;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
}

function runsHtml(runs) {
  return runs
    .slice(0, 6)
    .map(
      (r) => `<div class="runinfo"><span><b style="color:${esc(roleColor(r.role))}">${esc(r.role)}</b> · ${esc(r.status)}${r.cost ? ` · $${r.cost.toFixed(2)}` : ''}${r.turns ? ` · ${r.turns} turns` : ''} · ${ago(r.startedAt)}${r.error ? ` · ${esc(r.error.slice(0, 160))}` : ''}</span>${
        r.status === 'running' ? `<button class="btn btn--sm btn--danger" data-stop="${esc(r.id)}">Stop</button>` : ''
      }</div>`,
    )
    .join('');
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
  renderApprovals();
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
  state.runs = s.runs;
  state.approvals = s.approvals;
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
      if (!state.adding) renderBoard();
      renderDrawer();
    }
  });
  es.addEventListener('runs', (m) => {
    state.runs = JSON.parse(m.data);
    renderTeam();
    renderBoard();
    renderDrawer();
  });
  es.addEventListener('approvals', (m) => {
    state.approvals = JSON.parse(m.data);
    renderApprovals();
    if (state.approvals.length) document.title = `(${state.approvals.length}) devcrew`;
    else document.title = 'devcrew';
  });
  es.addEventListener('projects', () => load().catch(() => {}));
  // A reconnect after the server restarts: take a fresh snapshot.
  let first = true;
  es.addEventListener('open', () => {
    if (!first) load().catch(() => {});
    first = false;
  });
}

// ---------- interactions ----------
document.addEventListener('click', guard(async (ev) => {
  const t = ev.target.closest('button, .card');
  if (!t) return;
  const p = project();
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
  } else if (t.dataset.add) {
    state.adding = t.dataset.add;
    renderBoard();
  } else if ('cancelAdd' in t.dataset) {
    state.adding = null;
    renderBoard();
  } else if (t.dataset.card) {
    state.openCard = t.dataset.card;
    renderDrawer();
  } else if ('close' in t.dataset) {
    state.openCard = null;
    renderDrawer();
  } else if (t.dataset.allow || t.dataset.deny) {
    await api('POST', `/api/approvals/${t.dataset.allow || t.dataset.deny}`, { allow: !!t.dataset.allow });
  } else if (t.dataset.stop) {
    await api('POST', `/api/runs/${t.dataset.stop}/stop`, {});
  } else if (t.dataset.run && p) {
    await api('POST', `/api/projects/${p.id}/cards/${encodeURIComponent(state.openCard)}/run`, { role: t.dataset.run });
    toast(`${t.dataset.run} started on ${state.openCard}`);
  } else if ('pipeline' in t.dataset && p) {
    await api('POST', `/api/projects/${p.id}/cards/${encodeURIComponent(state.openCard)}/run`, { pipeline: true });
    toast(`Whole flow started on ${state.openCard}`);
  } else if ('delete' in t.dataset && p) {
    if (!confirm(`Delete ${state.openCard}?`)) return;
    await api('DELETE', `/api/projects/${p.id}/cards/${encodeURIComponent(state.openCard)}`);
    state.openCard = null;
    renderDrawer();
  }
}));

document.addEventListener('submit', guard(async (ev) => {
  const form = ev.target;
  const p = project();
  if (form.dataset.new && p) {
    ev.preventDefault();
    const title = form.title.value.trim();
    if (!title) return;
    await api('POST', `/api/projects/${p.id}/cards`, { title, status: form.dataset.new });
    state.adding = null;
  } else if (form.id === 'card-form' && p) {
    ev.preventDefault();
    const f = new FormData(form);
    await api('PATCH', `/api/projects/${p.id}/cards/${encodeURIComponent(state.openCard)}`, {
      title: f.get('title'),
      description: f.get('description'),
      acceptance: String(f.get('acceptance')).split('\n'),
      status: f.get('status'),
      assignee: f.get('assignee') || null,
    });
    document.activeElement?.blur();
    toast('Saved');
  } else if (form.id === 'comment-form' && p) {
    ev.preventDefault();
    await api('POST', `/api/projects/${p.id}/cards/${encodeURIComponent(state.openCard)}/comments`, { text: form.text.value, author: 'human' });
    form.reset();
  } else if (form.id === 'ask-form') {
    if (ev.submitter?.value !== 'send') return;
    if (!p) return toast('Pick a project first', true);
    const f = new FormData(form);
    await api('POST', `/api/projects/${p.id}/ask`, { role: f.get('role'), prompt: f.get('prompt') });
    form.reset();
    toast('Request sent to the team');
  }
}));

// Drag cards between columns.
let dragId = null;
document.addEventListener('dragstart', (e) => {
  const card = e.target.closest?.('.card');
  if (!card) return;
  dragId = card.dataset.card;
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
});
document.addEventListener('dragend', (e) => {
  e.target.closest?.('.card')?.classList.remove('dragging');
  document.querySelectorAll('.col.drop').forEach((c) => c.classList.remove('drop'));
});
document.addEventListener('dragover', (e) => {
  const col = e.target.closest?.('.col');
  if (!col || !dragId) return;
  e.preventDefault();
  document.querySelectorAll('.col.drop').forEach((c) => c !== col && c.classList.remove('drop'));
  col.classList.add('drop');
});
document.addEventListener('drop', guard(async (e) => {
  const col = e.target.closest?.('.col');
  const p = project();
  if (!col || !dragId || !p) return;
  e.preventDefault();
  const id = dragId;
  dragId = null;
  const card = cardById(id);
  if (card && card.status !== col.dataset.col) {
    card.status = col.dataset.col;
    renderBoard();
    await api('PATCH', `/api/projects/${p.id}/cards/${encodeURIComponent(id)}`, { status: col.dataset.col });
  }
}));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.openCard) {
    state.openCard = null;
    renderDrawer();
  }
});

$('#ask-open').addEventListener('click', () => {
  const roles = rolesFor(state.current);
  $('#ask-role').innerHTML = roles.map((r) => `<option value="${esc(r.id)}">${esc(r.title)}</option>`).join('');
  $('#ask').showModal();
});

setInterval(() => {
  renderTeam();
  renderSessions();
}, 30_000);

load()
  .then(connect)
  .catch((e) => toast(`Could not reach the devcrew server: ${e.message}`, true));
