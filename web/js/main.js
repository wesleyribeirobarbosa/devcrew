/* devcrew dashboard: boot, server stream, render loop and interactions. No build step: native ES modules.
   The dashboard only watches. Its only writes are to its own view: archive, restore and remove a project. */
import { hooks, loadSnapshot, onProjects, pauseActivity, projectById, receive, resumeActivity, restorePrimaryEnvironmentAfterPeer, state, ui } from './model.js';
import { $, extra, fitTop, invalidate, placePop, remeasure, renderActivity, renderAll, renderModal, renderPop, toast } from './view.js';
import { handoff, motionOn, resetFloor } from './floor.js';
import { hubDemoSnapshot, isHubDemo } from './hub-demo.js';
import { hubApi, initHub, wireHub } from './hub.js';
import { apiErrorMessage, applyChromeI18n, connLabel, loadLocale, tf, t } from './i18n.js';

const SPLASH_MIN_MS = 600;
const splashMessages = () => [t('dash.splash.connecting'), t('dash.splash.loadingProjects'), t('dash.splash.syncingBoard')];
let splashStarted = 0;
let splashTicker;
let splashFinished = false;

function refreshSplashStatus() {
  const el = $('#splash-status');
  if (el && !splashFinished) el.textContent = splashMessages()[0];
}

function startSplash() {
  splashStarted = performance.now();
  const el = $('#splash-status');
  if (!el) return;
  const msgs = splashMessages();
  let i = 0;
  el.textContent = msgs[0];
  splashTicker = setInterval(() => {
    el.textContent = msgs[i++ % msgs.length];
  }, 700);
}
function endSplash() {
  if (splashFinished) return;
  splashFinished = true;
  clearInterval(splashTicker);
  const delay = Math.max(0, SPLASH_MIN_MS - (performance.now() - splashStarted));
  setTimeout(() => {
    document.body.classList.add('app--ready');
    $('#splash')?.setAttribute('aria-hidden', 'true');
  }, delay);
}
hooks.invalidate = invalidate;
hooks.handoff = handoff;
ui.motion = true;
// ---------- server ----------
async function api(method, path, body, opts = {}) {
  const mutating = method !== 'GET' && method !== 'HEAD';
  if (mutating && ui.readOnlyEnv) {
    throw new Error(t('dash.readOnlyEnv'));
  }
  const headers = { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.headers ?? {}) };
  const res = await fetch(path, body === undefined ? { method, headers } : { method, headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(apiErrorMessage(data.error) || `HTTP ${res.status}`);
  return data;
}
/** A full snapshot: on load, after a reconnect and when the list of projects changes. */
async function load() {
  const snap = isHubDemo() ? hubDemoSnapshot() : await api('GET', '/api/state');
  loadSnapshot(snap);
  if (isHubDemo()) {
    try {
      localStorage.setItem('devcrew-hub-help-seen', '1');
    } catch {}
  }
  // A pause keeps its moment across a snapshot: the new events are numbered again.
  if (ui.actPaused) pauseActivity();
  try {
    renderAll();
  } catch (err) {
    console.error('devcrew: render failed after load', err);
  }
}
function setConn(cls) {
  const conn = $('#conn');
  if (!conn) return;
  conn.className = `conn ${cls}`;
  const kind = cls === 'down' ? 'down' : cls === 'demo' ? 'demo' : cls === 'live' ? 'live' : 'connecting';
  conn.lastChild.textContent = connLabel(kind);
}
function connect() {
  if (isHubDemo()) {
    setConn('demo');
    return;
  }
  const es = new EventSource('/api/stream');
  let first = true;
  es.addEventListener('open', () => {
    setConn('live');
    // A reconnect after the server restarts: take a fresh snapshot (no walkers are replayed from it).
    if (!first) load().catch(() => {});
    first = false;
  });
  es.onerror = () => setConn('down');
  const on = (type, fn) => es.addEventListener(type, (m) => {
    try {
      fn(JSON.parse(m.data));
    } catch (err) {
      console.warn(`devcrew: bad ${type} message`, err);
    }
  });
  on('crew', (e) => receive('crew', e));
  on('board', (b) => receive('board', b));
  on('limits', (l) => receive('limits', l));
  on('turn', (t) => receive('turn', t));
  on('projects', (list) => {
    onProjects(list);
    // New projects bring their board and roles: read them in a snapshot.
    load().catch(() => invalidate());
  });
  on('panels', (list) => receive('panels', list));
  on('panelRoles', (data) => receive('panelRoles', data));
}

wireHub({ api: hubApi, renderAll: () => renderAll() });

// ---------- interactions (navigation only) ----------
const focusables = (root) => [...root.querySelectorAll('button:not([disabled]), input, summary, [href], [tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
const refocus = (el) => (el?.isConnected ? el : el?.dataset?.k ? $(`[data-k="${CSS.escape(el.dataset.k)}"]`) : null)?.focus?.();
function openPop(type, anchor) {
  if (ui.pop === type && ui.popAnchor === anchor.dataset.k) return closePop();
  if (!ui.pop) ui.opener.pop = anchor;
  Object.assign(ui, { pop: type, popAnchor: anchor.dataset.k ?? null, popSection: anchor.dataset.section ?? null, projSearch: '', rowMenu: null, rowConfirm: null });
  if (type === 'usage') ui.usageOpen = anchor.dataset.editor ?? null; // an editor of the bar opens its row; the "Usage" button opens them all collapsed
  renderPop();
  placePop();
  ($('#proj-search') ?? $('#pop'))?.focus();
  const target = ui.popSection ? $(`#psec-${ui.popSection}`) : type === 'usage' && ui.usageOpen ? $(`#ue-${ui.usageOpen}`) : null;
  target?.scrollIntoView({ block: 'nearest' });
  invalidate();
}
function closePop() {
  if (!ui.pop) return;
  ui.pop = null;
  ui.rowMenu = null;
  renderPop();
  refocus(ui.opener.pop);
  ui.opener.pop = null;
}
function openModal(m, opener) {
  if (!ui.modal) ui.opener.modal = opener ?? document.activeElement;
  if (ui.pop) (ui.pop = null), renderPop();
  ui.modal = m;
  renderModal();
  invalidate();
}
function closeModal() {
  if (!ui.modal) return;
  ui.modal = null;
  renderModal();
  refocus(ui.opener.modal);
  ui.opener.modal = null;
}
function selectProject(pid) {
  ui.current = pid && pid !== ui.current ? pid : null;
  resetFloor(); // another view of the floor: no walking in or out
  ui.openSession = null;
  closePop();
  renderAll();
}
/** Archive, restore and remove go to the server; the confirm step for remove is in the popover. */
async function projectAction(act, pid) {
  const p = projectById(pid);
  if (act === 'cancel') ui.rowConfirm = null;
  else if (act === 'remove') ui.rowConfirm = pid;
  else if (act === 'hub-inbox' && p?.panelId) {
    try {
      await api('DELETE', `/api/panels/${encodeURIComponent(p.panelId)}/projects/${encodeURIComponent(pid)}`, undefined, { headers: { 'x-devcrew': 'dashboard' } });
      toast(tf('hub.projectToInbox', { project: p.name }));
      if (ui.current === pid) ui.current = null;
    } catch (e) {
      toast(apiErrorMessage(e.message ?? e), true);
    }
    ui.rowMenu = null;
    renderAll();
    return;
  } else if (p && ['remove-yes', 'archive', 'restore'].includes(act)) {
    try {
      if (act === 'remove-yes') await api('POST', `/api/projects/${encodeURIComponent(pid)}/remove`, {});
      else await api('POST', `/api/projects/${encodeURIComponent(pid)}/archive`, { archived: act === 'archive' });
      if (ui.current === pid && act !== 'restore') ui.current = null;
      toast(
        act === 'remove-yes'
          ? tf('dash.toast.removed', { name: p.name })
          : act === 'archive'
            ? tf('dash.toast.archived', { name: p.name })
            : tf('dash.toast.restored', { name: p.name }),
      );
      ui.rowMenu = ui.rowConfirm = null;
      await load();
    } catch (e) {
      toast(
        tf('dash.toast.actionFailed', {
          action: act === 'remove-yes' ? t('dash.toast.actionRemove') : t('dash.toast.actionArchive'),
          name: p.name,
          message: e.message ?? e,
        }),
        true,
      );
    }
  }
  renderAll();
}
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-close-pop],[data-close-modal],[data-open],[data-pid],[data-urow],[data-rowmenu],[data-pact],[data-role],[data-card],[data-node],[data-session],[data-turn],[data-sess],[data-act],[data-src],[data-tab],[data-colnav]');
  if (!t) return;
  const d = t.dataset;
  if ('closePop' in d) return closePop();
  if ('closeModal' in d) return closeModal();
  if (d.open) return openPop(d.open, t);
  if ('pid' in d) return selectProject(d.pid);
  if (d.urow) {
    ui.usageOpen = ui.usageOpen === d.urow ? null : d.urow; // one row open at a time
    renderPop();
    return void $(`#ue-${d.urow}`)?.scrollIntoView({ block: 'nearest' });
  }
  if (d.rowmenu) {
    ui.rowMenu = ui.rowMenu === d.rowmenu ? null : d.rowmenu;
    ui.rowConfirm = null;
    return renderPop();
  }
  if (d.pact) return void projectAction(d.pact, d.target);
  if (d.role) return openModal({ type: 'role', id: d.role }, t);
  if (d.card) return openModal({ type: 'card', id: d.card, node: null, back: d.fromRole ? { type: 'role', id: d.fromRole } : null }, t);
  if (d.node) {
    ui.modal.node = ui.modal.node === d.node ? null : d.node;
    renderModal();
    return void $('#fdetail')?.scrollIntoView({ block: 'nearest', behavior: motionOn() ? 'smooth' : 'auto' });
  }
  if (d.session) {
    ui.openSession = ui.openSession === d.session ? null : d.session;
    return renderActivity();
  }
  if (d.turn) {
    ui.openTurn = ui.openTurn === d.turn ? null : d.turn;
    return renderActivity();
  }
  if (d.sess) return openModal({ type: 'session', id: d.sess }, t);
  if (d.src) {
    if (d.src === 'all') ui.srcOff.clear();
    else if (!ui.srcOff.delete(d.src)) ui.srcOff.add(d.src);
    return renderAll();
  }
  if (d.tab) {
    ui.tab = d.tab;
    return renderActivity();
  }
  if (d.colnav) return void $(`.col[data-col="${CSS.escape(d.colnav)}"]`)?.scrollIntoView({ inline: 'start', block: 'nearest', behavior: motionOn() ? 'smooth' : 'auto' });
  const act = d.act;
  if (act === 'settings') return void import('./settings.js').then((m) => m.openSettings()).catch((e) => toast(String(e.message ?? e), true));
  if (act === 'hub-back') {
    ev.preventDefault();
    restorePrimaryEnvironmentAfterPeer();
    ui.panelId = null;
    ui.panelEnvId = 'primary';
    ui.current = null;
    renderAll();
    return;
  }
  if (act === 'activity-toggle') ui.activityOpen = !ui.activityOpen;
  else if (act === 'raw') ui.raw = !ui.raw;
  else if (act === 'act-live') (ui.actMode = 'live'), resumeActivity();
  else if (act === 'act-history') {
    if (!ui.actPaused) pauseActivity(); // History reads a still picture; a pause made in Live keeps its moment
    ui.actMode = 'history';
  } else if (act === 'act-pause') ui.actPaused ? resumeActivity() : pauseActivity();
  else if (act === 'act-shownew') pauseActivity();
  else if (act === 'turns-all') ui.showAllTurns = !ui.showAllTurns;
  else if (act === 'done-all') ui.showAllDone = !ui.showAllDone;
  else if (act === 'modal-back') ui.modal = ui.modal?.back ?? null;
  else if (act === 'goto-waiting') {
    Object.assign(ui, { activityOpen: true, tab: 'activity', raw: false, actMode: 'live' });
    resumeActivity();
  }
  renderAll();
  if (act === 'activity-toggle') $(ui.activityOpen ? '[data-k="act-collapse"]' : '#act-rail')?.focus();
  if (act === 'act-live' || act === 'act-history') (($('#act-body').scrollTop = 0), $(`[data-k="seg-${ui.actMode}"]`)?.focus({ preventScroll: true }));
  if (act === 'goto-waiting') $('#act-body').scrollTop = 0;
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    if (ui.rowMenu) {
      const k = `pmore-${ui.rowMenu}`;
      ui.rowMenu = ui.rowConfirm = null;
      renderPop();
      $(`[data-k="${CSS.escape(k)}"]`)?.focus();
    } else if (ui.pop) closePop();
    else if (ui.modal) closeModal();
    return;
  }
  // Keep Tab inside the open popover or modal.
  const layer = ui.pop ? $('#pop') : ui.modal ? $('#modal-box') : null;
  if (ev.key !== 'Tab' || !layer) return;
  const list = focusables(layer);
  if (!list.length) return ev.preventDefault();
  const first = list[0];
  const last = list.at(-1);
  if (!layer.contains(document.activeElement)) (ev.preventDefault(), first.focus());
  else if (ev.shiftKey && (document.activeElement === first || document.activeElement === layer)) (ev.preventDefault(), last.focus());
  else if (!ev.shiftKey && document.activeElement === last) (ev.preventDefault(), first.focus());
});
document.addEventListener('input', (ev) => {
  if (ev.target.id !== 'proj-search') return;
  ui.projSearch = ev.target.value;
  renderPop();
});
// <details> remember their state across re-renders (toggle does not bubble: listen in the capture phase).
document.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target;
    const [set, key] = d.dataset?.sec ? [ui.openSecs, d.dataset.sec] : d.dataset?.group ? [ui.openGroups, d.dataset.group] : [];
    if (!set) return;
    if (d.open) set.add(key);
    else set.delete(key);
  },
  true,
);

// ---------- boot ----------
new ResizeObserver(() => {
  fitTop();
  placePop();
}).observe($('#top'));
// The bundled fonts change text widths: measure the top bar again once they are in.
document.fonts?.ready.then(() => (remeasure(), invalidate()));
window.addEventListener('resize', invalidate);
window.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener?.('change', invalidate);
setInterval(invalidate, 1000);

let told = false;
let hubReady = false;
const boot = () =>
  loadLocale()
    .then(() => {
      applyChromeI18n();
      refreshSplashStatus();
      startSplash();
      renderAll();
    })
    .then(() => (hubReady ? Promise.resolve() : initHub().then(() => {
      hubReady = true;
    })))
    .then(() => load())
    .then(() => {
      endSplash();
      renderAll();
      connect();
    })
    .catch((e) => {
      setConn('down');
      if (!told) toast(tf('dash.error.server', { message: e.message ?? e }), true);
      told = true;
      // Keep trying: the server may be starting.
      setTimeout(boot, 5000);
    });
boot();
