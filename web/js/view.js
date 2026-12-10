/* devcrew dashboard: renderers. Small functions, each one writes one region with setHtml. */
import {
  COL_OWNER, COLS, SHORT_METER, SRC, TOK_KEYS, activeCardKeys, activeSources, actVisible, ago, canonRole, cardByKey, cardFlow, cardKeyOf, cardTokens, cards, chipModel,
  clampPct, clock, currentProject, doingNow, dur, editorUsage, endedTurnRoles, esc, fmtTokens, gaugeModel, historyTurns, initials, instances, isBusy, isWaiting, liveRows,
  liveTurnRoles, modelName, newSincePause, openCard, panelNow, pathColor, pctLevel, plural, projectById, projectColor, projectGroups, projectName, projectStatus, roleById,
  roleStatus, sessions, srcName, srcShown, stamp, stampShort, state, staleText, sumTokens, timeBucket, tokTotal, turnRoles, ui, upToPause, waitingSessions,
} from './model.js';
import { teamHtml } from './floor.js';
import { renderHub } from './hub.js';
import { t, tf } from './i18n.js';

// ---------- helpers ----------
export const $ = (sel, root = document) => root.querySelector(sel);
/** innerHTML only when it changed, keeping keyboard focus on the element with the same data-k. */
export function setHtml(el, html) {
  if (!el || el.__html === html) return false;
  const a = document.activeElement;
  const k = a && el.contains(a) ? a.dataset.k : null;
  el.innerHTML = html;
  el.__html = html;
  if (k) el.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
  return true;
}
export function toast(msg, bad = false) {
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.textContent = msg;
  const tray = $('#toasts') ?? (() => {
    const t = document.createElement('div');
    t.className = 'toasts';
    t.id = 'toasts';
    t.setAttribute('aria-live', 'polite');
    document.body.append(t);
    return t;
  })();
  tray.append(el);
  setTimeout(() => el.remove(), bad ? 5000 : 2800);
}
export const extra = { title: 'devcrew' };
export const ICON = {
  warn: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2 1.5 13.5h13L8 2Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.5v3.2M8 11.4v.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  check: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m5 8.2 2.1 2.1L11 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  comment: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v7.5H7l-3 2.5v-2.5H2.5Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  back: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4 2.5 7.5 6 11M3 7.5h7a3.5 3.5 0 0 1 0 7H8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chevron: '<svg class="ic ic--chev" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  panel: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10 3v10" stroke="currentColor" stroke-width="1.4"/></svg>',
  pause: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  play: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7.5-4.5Z" fill="currentColor"/></svg>',
  filter: '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M4.5 8h7M6.5 12h3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};

let dirty = false;
export function invalidate() {
  if (dirty) return;
  dirty = true;
  requestAnimationFrame(() => {
    dirty = false;
    renderAll();
  });
}
export function renderAll() {
  renderHub();
  if (!ui.panelId) return;
  renderTop();
  renderTeam();
  renderBoard();
  renderActivity();
  renderPop();
  renderModal();
  const n = waitingSessions().length;
  document.title = n ? `⚠ ${tf('dash.title.waiting', { n })}` : extra.title;
}

// Shared pieces.
const ptag = (path) => (path ? `<span class="ptag" style="--p:${esc(pathColor(path))}">${esc(projectName(path))}</span>` : '');
/** An editor is its colour dot plus its full name. Dense lists use the dot alone, with the name as tooltip and label. */
const edot = (src) => (SRC[src] ? `<i class="edot" style="--c:${SRC[src].color}" role="img" title="${esc(SRC[src].name)}" aria-label="${esc(SRC[src].name)}"></i>` : '');
const ename = (src) => (SRC[src] ? `<span class="ename" style="--c:${SRC[src].color}"><i class="edot" aria-hidden="true"></i>${esc(SRC[src].name)}</span>` : src ? `<span class="ename">${esc(srcName(src))}</span>` : '');
/** A role's short code in its colour; roles nobody defines render muted with their id. */
const rchip = (id, n = 1) => {
  const r = roleById(id);
  if (r) return `<span class="rchip" style="--c:${esc(r.color)}" title="${esc(r.title)}">${esc(r.short)}${n > 1 ? `×${n}` : ''}</span>`;
  return id ? `<span class="rchip" title="${esc(id)}">${esc(id === 'devcrew' ? 'auto' : id)}${n > 1 ? `×${n}` : ''}</span>` : '';
};
const mchip = (m) => `<span class="mchip" title="${esc(m)}">${esc(modelName(m))}</span>`;
const roleName = (id) => {
  const r = roleById(id);
  return `<b style="color:${esc(r?.color ?? 'var(--muted)')}">${esc(r?.title ?? (id === 'devcrew' ? 'auto' : (id ?? 'someone')))}</b>`;
};
const tokBreakdown = (t) => `input ${fmtTokens(t.input ?? 0)} · output ${fmtTokens(t.output ?? 0)} · cache read ${fmtTokens(t.cacheRead ?? 0)} · cache write ${fmtTokens(t.cacheWrite ?? 0)}`;
function ring(pct) {
  const v = pct === null ? '' : `<circle class="ring__v" cx="10" cy="10" r="7.5" stroke-dasharray="${((clampPct(pct) / 100) * 47.12).toFixed(2)} 47.12" transform="rotate(-90 10 10)"/>`;
  return `<svg class="ring ${pct === null ? 'ring--none' : ''}" viewBox="0 0 20 20" aria-hidden="true"><circle class="ring__t" cx="10" cy="10" r="7.5"/>${v}</svg>`;
}

// ----- top bar: project chips and usage gauges, compacted by the width that is really free -----
function chipHtml(c, level, bare = false) {
  const cls = ['pchip', c.run && 'run', c.wait && 'wait', c.on && 'on'].filter(Boolean).join(' ');
  const status = c.wait ? t('dash.chip.waitingApproval') : c.run ? t('dash.chip.runningNow') : t('dash.chip.idle');
  const marks = level === 0 && c.marks.length ? `<span class="rmarks">${c.marks.map((m) => `<b style="color:${esc(m.role.color)}">${esc(m.role.short)}${m.n > 1 ? `×${m.n}` : ''}</b>`).join('')}</span>` : '';
  const clear = c.on && !bare ? `<button type="button" class="pchip__x" data-pid="" data-k="chip-clear" aria-label="${esc(t('dash.chip.clearFilter'))}" title="${esc(t('dash.chip.showAllProjects'))}">${ICON.close}</button>` : '';
  return `<span class="${cls}" style="--p:${projectColor(c.p.id)}"><button type="button" data-pid="${esc(c.p.id)}" data-k="chip-${esc(c.p.id)}" aria-pressed="${c.on}" title="${esc(c.p.name)} · ${status}${c.on ? t('dash.chip.selected') : ''}"><i class="dot"></i><span class="pchip__name">${esc(level >= 2 ? initials(c.p.name) : c.p.name)}</span>${marks}</button>${clear}</span>`;
}
/** "All" comes first at every level: it is the no-filter state, selected by default.
    L0 name + role marks · L1 name · L2 initials · L3 one "N active" chip. The selected project always keeps its own chip.
    Level 4 is L3 for the narrowest phones; level 5 drops the dots too. */
function chipsHtml(level) {
  const list = chipModel();
  const all = `<span class="pchip pchip--all ${ui.current ? '' : 'on'}"><button type="button" data-pid="" data-k="chip-all" aria-pressed="${!ui.current}" title="${ui.current ? esc(t('dash.chip.showAllAgain')) : esc(t('dash.chip.everySelected'))}">${esc(t('dash.chip.all'))}</button></span>`;
  if (level < 3) return all + list.map((c) => chipHtml(c, level)).join('');
  const sel = list.find((c) => c.on);
  const act = list.filter((c) => c.run || c.wait);
  const tight = level >= 4;
  const names = act.map((c) => c.p.name).join(', ');
  const sum = act.length
    ? `<button type="button" class="pchip pchip--sum ${act.some((c) => c.wait) ? 'wait' : 'run'}" data-open="projects" data-section="active" data-k="chip-sum" title="${esc(names)}" aria-label="${esc(tf('dash.chip.activeAria', { n: act.length, names }))}">${level === 5 ? '' : `<span class="stack">${act.slice(0, tight ? 3 : 5).map((c) => `<i style="--p:${c.wait ? 'var(--amber)' : projectColor(c.p.id)}"></i>`).join('')}</span>`}<span>${tight ? act.length : tf('dash.chip.active', { n: act.length })}</span></button>`
    : '';
  return all + (sel ? chipHtml(sel, 2, tight) + (tight ? '' : sum) : sum);
}
function gaugeHtml(g, level) {
  const s = SRC[g.src];
  const n = g.worst === null ? '–' : Math.round(g.worst);
  // The name is never abbreviated: it is either written in full or left to the tooltip.
  const named = level === 0 || (level === 1 && (g.live || (g.worst ?? 0) >= 70));
  const title = `${s.name}: ${g.worst === null ? t('dash.usage.noPlan') : tf('dash.usage.tightestOne', { n })}${g.wait ? t('dash.usage.waiting') : g.live ? t('dash.usage.inUse') : ''}${g.stale ? t('dash.usage.stale') : ''}`;
  const cls = ['g', g.level, g.live && 'live', g.stale && 'stale', g.wait && 'wait', !named && 'g--mini'].filter(Boolean).join(' ');
  const stale = g.stale ? '<i class="g__stale" aria-hidden="true">!</i>' : '';
  const text = named ? `<span class="g__name">${esc(s.name)}</span>` : '';
  const num = named ? `<span class="g__n">${n}${g.worst === null ? '' : '<small>%</small>'}</span>` : '';
  return `<button type="button" class="${cls}" style="--c:${s.color}" data-open="usage" data-editor="${g.src}" data-k="g-${g.src}" title="${esc(title)}" aria-label="${esc(title)}"><i class="edot" aria-hidden="true"></i>${text}${ring(g.worst)}${num}${stale}</button>`;
}
/** U0 dot + full name + ring + percent · U1 the name only for editors in use now or at 70% and above ·
    U2 dots + rings · U3 one "Usage" button with the worst ring and percent. */
function gaugesHtml(level) {
  const list = gaugeModel();
  if (!list.length) return '';
  if (level < 3) return list.map((g) => gaugeHtml(g, level)).join('');
  const data = list.filter((g) => g.worst !== null);
  const worst = data.length ? Math.max(...data.map((g) => g.worst)) : null;
  const cls = ['g', 'g--all', worst === null ? '' : pctLevel(worst), list.some((g) => g.live) && 'live', list.some((g) => g.stale) && 'stale', list.some((g) => g.wait) && 'wait'].filter(Boolean).join(' ');
  const detail = worst === null ? t('dash.usage.noPlan') : tf('dash.usage.tightest', { n: Math.round(worst) });
  const title = tf('dash.usage.title', { detail, n: list.length });
  return `<button type="button" class="${cls}" data-open="usage" data-k="g-all" title="${esc(title)}" aria-label="${esc(title)}"><span class="g__label">${esc(t('dash.usage.label'))}</span>${ring(worst)}<span class="g__n">${worst === null ? '–' : `${Math.round(worst)}<small>%</small>`}</span>${list.some((g) => g.stale) ? '<i class="g__stale" aria-hidden="true">!</i>' : ''}</button>`;
}
const topCache = { key: '', chips: [], gauges: [], cw: [], gw: [] };
/** Order in which detail is given up as the bar gets narrower: [chip level, usage level]. */
const FIT_ORDER = [[0, 0], [1, 0], [1, 1], [1, 2], [2, 2], [3, 2], [3, 3], [4, 3], [5, 3]];
function settingsBtnHtml() {
  return `<button type="button" class="setbtn" data-act="settings" data-k="settings" aria-label="${esc(t('dash.top.settingsAria'))}" title="${esc(t('dash.top.settingsTitle'))}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg><span class="setbtn__l">${esc(t('dash.top.settings'))}</span></button>`;
}

function renderTop() {
  const waiting = waitingSessions().length;
  const onPanel = !!ui.panelId;
  const topActions = $('#top-actions');
  if (topActions) {
    const hubBtn = onPanel
      ? `<button type="button" class="tab top-hub" data-act="hub-back" data-k="hub-back" title="${esc(t('hub.back'))}"><span class="tab__txt">${esc(t('hub.topHub'))}</span></button>`
      : '';
    const conn = topActions.querySelector('#conn');
    const ro = topActions.querySelector('#ro');
    const tail = `${conn ? conn.outerHTML : ''}${ro ? ro.outerHTML : ''}`;
    setHtml(topActions, `${hubBtn}${settingsBtnHtml()}${tail}`);
  }
  document.body.classList.toggle('no-motion', false);
  const panelProjects = state.projects.filter((p) => !ui.panelId || p.panelId === ui.panelId);
  setHtml($('#projects-tab'), `<svg class="ic tab__ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h4l1.5 1.5H14v6.5H2Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg><span class="tab__txt">${esc(t('dash.top.projects'))}</span><b>${panelProjects.length}</b>${ICON.chevron}`);
  $('#projects-tab').setAttribute('aria-label', tf('dash.top.projectsAria', { n: panelProjects.length }));
  const alert = $('#alert');
  alert.hidden = !waiting;
  setHtml(alert, waiting ? `${ICON.warn}<b>${waiting}</b><span class="alert__txt">${esc(t('dash.alert.waiting'))}</span>` : '');
  alert.title = waiting ? tf('dash.alert.waitingTitle', { n: waiting }) : '';
  topCache.chips = [0, 1, 2, 3, 4, 5].map(chipsHtml);
  topCache.gauges = [0, 1, 2, 3].map(gaugesHtml);
  const key = topCache.chips.join('\u0001') + topCache.gauges.join('\u0001');
  if (key !== topCache.key) {
    // Measure every level once per content change, off screen.
    const box = $('#measure');
    const width = (cls, html) => {
      box.innerHTML = `<div class="${cls}">${html}</div>`;
      return html ? box.firstChild.getBoundingClientRect().width : 0;
    };
    topCache.cw = topCache.chips.map((h) => (h ? width('chips', h) + 2 : 0));
    topCache.gw = topCache.gauges.map((h) => width('gauges', h));
    box.innerHTML = '';
    topCache.key = key;
  }
  fitTop();
}
/** Measured widths depend on the fonts: measure again once they are in. */
export const remeasure = () => (topCache.key = '');
/** Pick the most detailed levels that fit in one row. Runs on every render and on every resize of the bar. */
export function fitTop() {
  const top = $('#top-tools');
  const chipsEl = $('#chips');
  const gaugesEl = $('#gauges');
  if (!top || !topCache.key) return;
  const cs = getComputedStyle(top);
  const kids = [...top.children].filter((k) => k.id === 'chips' || k.id === 'gauges' || k.id === 'top-spacer' || k.getBoundingClientRect().width > 0);
  let fixed = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + (parseFloat(cs.columnGap) || 0) * (kids.length - 1);
  for (const k of kids) if (k !== chipsEl && k !== gaugesEl && k.id !== 'top-spacer') fixed += k.getBoundingClientRect().width;
  const avail = top.clientWidth - fixed - 2;
  const fits = (c, u) => topCache.cw[c] + topCache.gw[u] <= avail;
  let [c, u] = FIT_ORDER.find(([c, u]) => fits(c, u)) ?? [5, 3];
  // Whatever room is left after that goes back to the gauges first, then to the chips.
  while (u > 0 && fits(c, u - 1)) u--;
  while (c > 0 && fits(c - 1, u)) c--;
  setHtml(chipsEl, topCache.chips[c]);
  setHtml(gaugesEl, topCache.gauges[u]);
  if (ui.chipLevel !== c || ui.usageLevel !== u) {
    ui.chipLevel = c;
    ui.usageLevel = u;
  }
}

// ----- popovers: projects, usage, activity filter -----
function rowMenuHtml(p) {
  const id = esc(p.id);
  if (ui.rowConfirm === p.id)
    return `<div class="prow__menu"><p>${esc(tf('dash.projects.removeConfirm', { name: p.name }))}</p>
      <div class="row"><button type="button" class="btn btn--sm btn--danger" data-pact="remove-yes" data-target="${id}" data-k="pact-yes">${esc(t('dash.projects.removeYes'))}</button><button type="button" class="btn btn--sm" data-pact="cancel" data-k="pact-no">${esc(t('dash.common.cancel'))}</button></div></div>`;
  const first = p.archived
    ? `<button type="button" class="menu__item" role="menuitem" data-pact="restore" data-target="${id}" data-k="pact-a"><b>${esc(t('dash.projects.restore'))}</b><span>${esc(t('dash.projects.restoreHint'))}</span></button>`
    : `<button type="button" class="menu__item" role="menuitem" data-pact="archive" data-target="${id}" data-k="pact-a"><b>${esc(t('dash.projects.archive'))}</b><span>${esc(t('dash.projects.archiveHint'))}</span></button>`;
  const inbox =
    p.panelId && ui.panelId
      ? `<button type="button" class="menu__item" role="menuitem" data-pact="hub-inbox" data-target="${id}" data-k="pact-inbox"><b>${esc(t('hub.projectToInboxAction'))}</b><span>${esc(t('hub.projectToInboxHint'))}</span></button>`
      : '';
  return `<div class="prow__menu" role="menu">${first}${inbox}<button type="button" class="menu__item danger" role="menuitem" data-pact="remove" data-target="${id}" data-k="pact-r"><b>${esc(t('dash.projects.remove'))}</b><span>${esc(t('dash.projects.removeHint'))}</span></button></div>`;
}
function projectRowHtml(p) {
  const st = projectStatus(p);
  const open = (state.boards[p.id]?.cards ?? []).filter(openCard).length;
  const eds = Object.keys(SRC).filter((x) => sessions().some((s) => s.project === p.path && s.source === x));
  const menu = ui.rowMenu === p.id;
  const cls = ['prow', st.wait ? 'wait' : st.run ? 'run' : '', p.watched && 'watched', p.archived && 'archived', p.id === ui.current && 'on'].filter(Boolean).join(' ');
  return `<li class="${cls}" style="--p:${projectColor(p.id)}">
    <button type="button" class="prow__main" data-pid="${esc(p.id)}" data-k="prow-${esc(p.id)}" title="${esc(p.path)}">
      <i class="dot"></i><span class="prow__name">${esc(p.name)}</span>
      <span class="prow__meta">${p.watched ? '' : `<span>${esc(tf('dash.projects.open', { n: open }))}</span>`}${eds.map(edot).join('')}</span>
      <span class="prow__status">${esc(st.text)}${p.watched ? esc(t('dash.projects.watchedSuffix')) : ''}</span>
    </button>
    ${p.archived ? `<button type="button" class="btn btn--sm" data-pact="restore" data-target="${esc(p.id)}" data-k="prest-${esc(p.id)}">${esc(t('dash.projects.restore'))}</button>` : ''}
    <button type="button" class="prow__more" data-rowmenu="${esc(p.id)}" data-k="pmore-${esc(p.id)}" aria-expanded="${menu}" aria-label="${esc(tf('dash.projects.optionsAria', { name: p.name }))}" title="${esc(t('dash.projects.optionsTitle'))}">⋯</button>
    ${menu ? rowMenuHtml(p) : ''}
  </li>`;
}
function projectsBodyHtml() {
  if (!state.projects.length) return `<p class="pop__empty">${esc(t('dash.projects.empty'))}</p>`;
  const q = ui.projSearch.trim();
  const groups = projectGroups(q);
  const total = cards(false).filter(openCard).length;
  const inView = state.projects.filter((p) => !p.archived).length;
  const head = q ? '' : `<button type="button" class="prow__all ${ui.current ? '' : 'on'}" data-pid="" data-k="prow-all"><b>${esc(t('dash.projects.all'))}</b><span>${esc(tf('dash.projects.allMeta', { inView, open: total }))}</span></button>`;
  const body = groups
    .filter((g) => g[2].length)
    .map(([id, title, list, hint]) => `<section class="psec psec--${id}" id="psec-${id}"><h3>${title}<i>${list.length}</i>${hint ? `<small>${hint}</small>` : ''}</h3><ul>${list.map(projectRowHtml).join('')}</ul></section>`)
    .join('');
  return head + (body || `<p class="pop__empty">${esc(tf('dash.projects.noMatch', { q: ui.projSearch }))}</p>`);
}
function meterHtml(m) {
  const pct = clampPct(m.percent);
  const amount = m.limit ? `${Math.round(m.used).toLocaleString()} / ${Math.round(m.limit).toLocaleString()} ${esc(m.unit ?? '')}` : '';
  const reset = m.resetsAt ? `resets ${new Date(m.resetsAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '';
  return `<div class="meter ${pctLevel(pct)}">
    <div class="meter__top"><span>${esc(m.label)}</span><b>${pct.toFixed(pct < 10 ? 1 : 0)}%</b></div>
    <div class="meter__bar"><i style="width:${pct}%"></i></div>
    <div class="meter__sub">${[amount, reset].filter(Boolean).join(' · ')}</div>
  </div>`;
}
/** One limit on the collapsed row: short label, small bar, percent. */
function limHtml(m) {
  const pct = clampPct(m.percent);
  return `<span class="ulim ${pctLevel(pct)}"><span class="ulim__l">${esc(SHORT_METER[m.label] ?? m.label)}</span><span class="ulim__bar"><i style="width:${pct}%"></i></span><b>${Math.round(pct)}%</b></span>`;
}
function usageDetailHtml(g, u) {
  const lim = g.lim;
  const scope = currentProject() ? ` · ${esc(currentProject().name)}` : '';
  const models = u.models.length
    ? u.models.map(([m, a]) => `<div class="urow">${mchip(m)}<span>${a.tokens ? `${fmtTokens(a.tokens)} tokens · ` : ''}${plural(a.sessions, 'session')}</span></div>${a.tokens ? `<div class="usub">${tokBreakdown(a)}</div>` : ''}`).join('')
    : `<div class="urow muted">${u.sessions ? `${plural(u.sessions, 'session')}, model not reported yet` : 'no sessions'}</div>`;
  const limits = lim.meters?.length
    ? `<div class="meters ${g.stale ? 'stale' : ''}">${lim.meters.map(meterHtml).join('')}</div>${lim.updatedAt && !g.stale ? `<p class="usub">updated ${esc(ago(lim.updatedAt))}</p>` : ''}`
    : `<p class="note">${esc(lim.note ?? 'This editor shares no plan data.')}</p>`;
  return `<div class="ue__detail" id="ue-detail-${g.src}">
    ${g.stale ? `<p class="stale-note">${ICON.warn}<span>${esc(staleText(lim))}</span></p>` : ''}
    <div class="ue__cols">
      <div><span class="lbl">Plan limits</span>${limits}${lim.meters?.length && lim.note ? `<p class="note">${esc(lim.note)}</p>` : ''}</div>
      <div class="umodels"><span class="lbl">Models · last 24 h${scope}</span>${models}</div>
    </div>
  </div>`;
}
/** Summary first: one row per editor in an aligned grid. A click opens one row in place with the details. */
function usageBodyHtml() {
  const list = gaugeModel();
  if (!list.length) return '<p class="pop__empty">No editor was used in the last 24 hours.</p>';
  const rows = list.map((g) => ({ g, u: editorUsage(g.src) }));
  const tokens = rows.reduce((n, r) => n + r.u.models.reduce((k, [, a]) => k + a.tokens, 0), 0);
  const count = rows.reduce((n, r) => n + r.u.sessions, 0);
  const live = rows.filter((r) => r.u.live).length;
  const head = `<p class="utotal"><span>Last 24 h${currentProject() ? ` · ${esc(currentProject().name)}` : ''}</span><b>${fmtTokens(tokens)}</b> tokens<i>·</i><b>${count}</b> ${count === 1 ? 'session' : 'sessions'}<i>·</i><b>${rows.length}</b> ${rows.length === 1 ? 'editor' : 'editors'}${live ? `, ${live} in use now` : ''}</p>
    <div class="ue__cap" aria-hidden="true"><span>Editor</span><span>State</span><span>Model in use</span><span>Plan limits</span></div>`;
  return (
    head +
    rows
      .map(({ g, u }) => {
        const open = ui.usageOpen === g.src;
        const model = u.current ?? g.lim.model;
        const st = g.wait ? 'waiting' : u.live ? 'in use now' : 'idle';
        return `<section class="ue ${open ? 'open' : ''} ${u.live ? 'live' : ''} ${g.stale ? 'stale' : ''}" id="ue-${g.src}" style="--c:${SRC[g.src].color}">
        <button type="button" class="ue__row" data-urow="${g.src}" data-k="ue-${g.src}" aria-expanded="${open}" ${open ? `aria-controls="ue-detail-${g.src}"` : ''} title="${open ? 'Hide the details' : `Show the limits, models and tokens of ${esc(SRC[g.src].name)}`}">
          <span class="ue__ed"><i class="edot" aria-hidden="true"></i><b>${esc(SRC[g.src].name)}</b></span>
          <span class="ue__state ${g.wait ? 'wait' : u.live ? 'live' : ''}"><span${g.wait ? ' title="waiting for you"' : ''}>${st}</span>${g.stale ? `<span class="ue__stale" title="Numbers may be behind: last updated ${esc(ago(g.lim.updatedAt))}">${ICON.warn}stale</span>` : ''}</span>
          <span class="ue__low"><span class="ue__model">${model ? mchip(model) : '<span class="muted">not reported</span>'}</span><span class="ue__lims">${g.lim.meters?.length ? g.lim.meters.map(limHtml).join('') : '<span class="ue__none">no plan data</span>'}</span></span>
          ${ICON.chevron}
        </button>
        ${open ? usageDetailHtml(g, u) : ''}
      </section>`;
      })
      .join('')
  );
}
function filterBodyHtml() {
  const list = activeSources();
  return `<p class="pop__title">${esc(t('dash.pop.filterTitle'))}</p>${list
    .map((src) => `<button type="button" class="fitem" role="menuitemcheckbox" aria-checked="${srcShown(src)}" data-src="${src}" data-k="f-${src}"><i class="cb"></i>${ename(src)}</button>`)
    .join('')}<button type="button" class="fitem fitem--all" data-src="all" data-k="f-all">${esc(t('dash.pop.filterAll'))}</button>`;
}
const POP_LABEL = { projects: 'dash.projects.title', usage: 'dash.pop.usage', filter: 'dash.pop.filter' };
export function renderPop() {
  const root = $('#pop-root');
  const pop = ui.pop;
  $('#projects-tab').setAttribute('aria-expanded', String(pop === 'projects'));
  if (!pop) return void setHtml(root, '');
  const close = `<button type="button" class="iconbtn" data-close-pop data-k="pop-close" aria-label="${esc(t('dash.common.close'))}">${ICON.close}</button>`;
  const head =
    pop === 'projects'
      ? `<header class="pop__head"><h2>${esc(t('dash.projects.title'))}</h2><span class="muted">${esc(t('dash.projects.subtitle'))}</span>${close}</header>${state.projects.length > 6 ? `<div class="pop__searchbox"><input type="search" id="proj-search" class="pop__search" placeholder="${esc(t('dash.projects.search'))}" aria-label="${esc(t('dash.projects.search'))}" data-k="proj-search" autocomplete="off" /></div>` : ''}`
      : pop === 'usage'
        ? `<header class="pop__head"><h2>${esc(t('dash.pop.usage'))}</h2><span class="muted">${esc(t('dash.pop.usageHint'))}</span>${close}</header>`
        : '';
  const fresh = setHtml(root, `<div class="pop__backdrop" data-close-pop></div><div class="pop pop--${pop}" id="pop" role="dialog" aria-label="${esc(t(POP_LABEL[pop]))}" tabindex="-1">${head}<div class="pop__body" id="pop-body"></div></div>`);
  setHtml($('#pop-body'), pop === 'projects' ? projectsBodyHtml() : pop === 'usage' ? usageBodyHtml() : filterBodyHtml());
  if (fresh) placePop();
}
export function placePop() {
  const pop = $('#pop');
  if (!pop) return;
  const anchor = (ui.popAnchor && $(`[data-k="${CSS.escape(ui.popAnchor)}"]`)) || (ui.pop === 'usage' ? $('#gauges') : ui.pop === 'filter' ? $('#act-head') : $('#projects-tab'));
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const left = ui.pop === 'projects' ? r.left : r.right - w;
  pop.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.maxHeight = `${Math.max(160, window.innerHeight - r.bottom - 20)}px`;
}

// ----- team floor -----
export function renderTeam() {
  const el = $('#stations');
  const html = teamHtml();
  const n = (html.match(/class="station /g) ?? []).length;
  el.style.setProperty('--n', String(Math.max(1, n)));
  setHtml(el, html);
}

// ----- board -----
const COL_SHORT = { backlog: 'Back', todo: 'Todo', doing: 'Doing', review: 'Rev', qa: 'QA', done: 'Done' };
/** How long an open card has sat without any role touching it, or '' when it is recent. */
const STALL_MS = 30 * 60 * 1000;
function stalledFor(c, live) {
  if (live || c.status === 'done' || c.status === 'cancelled') return '';
  const t = Date.parse(c.updatedAt || c.history?.at(-1)?.at || '');
  if (!Number.isFinite(t)) return '';
  const ms = Date.now() - t;
  if (ms < STALL_MS) return '';
  const h = ms / 3.6e6;
  return h < 1 ? `${Math.round(ms / 6e4)}m` : h < 48 ? `${Math.floor(h)}h` : `${Math.floor(h / 24)}d`;
}
function cardHtml(c, active) {
  const live = active.has(c.key);
  const stalled = stalledFor(c, live);
  const tok = cardTokens(c);
  const who = roleById(c.assignee);
  const cls = ['card', c.status === 'cancelled' && 'cancelled', live && 'active', (ui.moved[c.key] ?? 0) > Date.now() && 'moved'].filter(Boolean).join(' ');
  return `<button type="button" class="${cls}" data-card="${esc(c.key)}" data-k="card-${esc(c.key)}" style="--p:${projectColor(c.pid)};--c:${esc(who?.color ?? 'var(--muted)')}">
    <span class="card__id">${ui.current ? '' : `<span class="card__proj">${esc(projectById(c.pid)?.name)}</span>`}<span>${esc(c.id)}</span>${live ? '<i class="card__live" title="Being worked on right now"></i>' : ''}</span>
    <span class="card__title">${esc(c.title)}</span>
    <span class="card__meta">${c.status === 'cancelled' ? '<span class="tag tag--cancel">cancelled</span>' : c.assignee ? (live || c.status === 'done' ? rchip(c.assignee) : `<span class="rchip--held" title="With ${esc(roleById(c.assignee)?.title ?? c.assignee)}: nobody is working on it right now">with ${rchip(c.assignee)}</span>`) : ''}${stalled ? `<span class="cnt cnt--stall" title="No role has touched this card for ${esc(stalled)}">stalled · ${esc(stalled)}</span>` : ''}${c.rejections ? `<span class="cnt cnt--rej" title="Sent back ${Number(c.rejections)}×">${ICON.back}${Number(c.rejections)}</span>` : ''}${c.acceptance?.length ? `<span class="cnt" title="${Number(c.acceptance.length) === 1 ? '1 acceptance criterion' : `${Number(c.acceptance.length)} acceptance criteria`}">${ICON.check}${Number(c.acceptance.length)}</span>` : ''}${c.comments?.length ? `<span class="cnt" title="${plural(c.comments.length, 'comment')}">${ICON.comment}${Number(c.comments.length)}</span>` : ''}${tok ? `<span class="cnt cnt--tok" title="Tokens spent on this card so far (every role)">${fmtTokens(tok)}<small>tok</small></span>` : ''}</span>
  </button>`;
}
const EMPTY = `<div class="empty"><h3>No projects yet</h3><p>Run this inside a project, then restart your editors:</p><pre><code>devcrew init</code></pre><p class="muted">Editors that already have devcrew hooks show up here as soon as they start a session.</p></div>`;
const byDate = (a, b) => String(a ?? '').localeCompare(String(b ?? ''));
export function renderBoard() {
  const p = currentProject();
  const board = $('#board');
  const meta = $('#board-meta');
  if (!state.projects.length) {
    meta.textContent = '';
    setHtml($('#colnav'), '');
    return void setHtml(board, EMPTY);
  }
  if (p?.watched) {
    meta.textContent = p.path;
    setHtml($('#colnav'), '');
    return void setHtml(board, `<div class="empty"><h3>Watching only</h3><p>This folder has no devcrew team, so there is no board. The Activity panel shows what happens here.</p><p>To get the team and the board:</p><pre><code>cd ${esc(p.path)}\ndevcrew init</code></pre></div>`);
  }
  const list = cards();
  const active = activeCardKeys();
  const shownProjects = p ? [p] : state.projects.filter((x) => !x.watched && !x.archived);
  const errors = shownProjects.map((x) => state.boards[x.id]?.error).filter(Boolean);
  meta.textContent = errors.length ? errors.join(' · ') : p ? `${plural(list.length, 'card')} · ${p.path.split(/[\\/]/).slice(-2).join('/')}` : `${plural(list.length, 'card')} · ${plural(shownProjects.length, 'project')}`;
  meta.title = p ? p.path : shownProjects.map((x) => x.path).join('\n');
  const cols = COLS.map((col) => ({
    col,
    cards: list.filter((c) => c.status === col || (col === 'done' && c.status === 'cancelled')).sort((a, b) => (col === 'done' ? byDate(b.updatedAt, a.updatedAt) : byDate(a.createdAt, b.createdAt))),
  }));
  setHtml($('#colnav'), cols.map(({ col, cards }) => `<button type="button" data-colnav="${col}" data-k="cn-${col}" class="st st--${col}">${COL_SHORT[col]}<b>${cards.length}</b></button>`).join(''));
  setHtml(
    board,
    cols
      .map(({ col, cards }) => {
        const cut = col === 'done' && !ui.showAllDone && cards.length > 5;
        const more = col === 'done' && cards.length > 5 ? `<button type="button" class="col__more" data-act="done-all" data-k="done-all">${ui.showAllDone ? 'Show latest 5' : `Show all (${cards.length})`}</button>` : '';
        return `<section class="col" data-col="${col}" aria-label="${col}">
          <header class="col__head"><span class="st st--${col}">${col}</span><i>${cards.length}</i></header>
          ${(cut ? cards.slice(0, 5) : cards).map((c) => cardHtml(c, active)).join('')}${more}
        </section>`;
      })
      .join(''),
  );
}

// ----- activity: waiting, Live (turns running now) and History (finished turns, milestones or the raw log) -----
const TL_GROUP = { tool: 'command', 'file.edit': 'file edit' };
/** Consecutive events of the same kind become one line: "14 commands", "6 file edits". */
function groupTurn(events) {
  const out = [];
  for (const e of events) {
    const g = TL_GROUP[e.kind] ?? null;
    const last = out.at(-1);
    if (g && last?.g === g) last.items.push(e);
    else out.push({ g, items: [e] });
  }
  return out;
}
const tlText = (e) => msText(e) ?? { cls: '', text: e.title };
/** The events of one turn, newest first, runs of commands and edits folded into one line. */
function timelineHtml(key, events) {
  const groups = groupTurn(events).reverse();
  const line = (e) => {
    const x = tlText(e);
    return `<time>${clock(e.at)}</time>${e.role ? rchip(e.role) : ''}<span class="tl__t ${x.cls ?? ''}">${esc(x.text)}</span>`;
  };
  const tl = groups
    .map((g) => {
      if (!g.g || g.items.length < 2) return `<li class="tl__e">${line(g.items[0])}</li>`;
      const gk = `${key}#${g.items[0].at}#${g.g}`;
      return `<li class="tl__g"><details data-group="${esc(gk)}" ${ui.openGroups.has(gk) ? 'open' : ''}><summary><time>${clock(g.items.at(-1).at)}</time><b>${g.items.length} ${g.g}s</b><span class="tl__last">${esc(g.items.at(-1).title)}</span>${ICON.chevron}</summary><ul>${g.items.slice(-40).reverse().map((e) => `<li>${line(e)}</li>`).join('')}</ul></details></li>`;
    })
    .join('');
  return tl ? `<ol class="tl">${tl}</ol>` : '<p class="muted">Nothing yet.</p>';
}
/** The story of a finished turn, as the server kept it: prompt, roles starting and finishing, errors, waits, card moves. */
const TM_CLS = { prompt: 'prompt', error: 'fail', waiting: 'wait', card: 'move', stop: 'dim' };
function turnTimelineHtml(t) {
  const list = [...(t.milestones ?? [])].reverse();
  if (!list.length) return '<p class="muted">Nothing recorded.</p>';
  return `<ol class="tl">${list
    .map((m) => {
      const cls = m.verdict ?? TM_CLS[m.kind] ?? '';
      const text = m.kind === 'prompt' ? `Prompt: ${m.title}` : m.kind === 'error' ? `Error: ${m.title}` : m.title;
      return `<li class="tl__e"><time>${clock(m.at)}</time>${m.role ? rchip(m.role) : ''}<span class="tl__t ${cls}">${esc(text)}</span></li>`;
    })
    .join('')}</ol>`;
}
const modelsHtml = (models) => {
  const list = Object.entries(models ?? {}).sort((a, b) => tokTotal(b[1]) - tokTotal(a[1]));
  return `<div class="sd__models">${list.length ? list.map(([m, tk]) => `<span title="${esc(tokBreakdown(tk))}">${mchip(m)}${tokTotal(tk) ? `<b>${fmtTokens(tokTotal(tk))}</b>` : ''}</span>`).join('') : '<span class="muted">not reported yet</span>'}</div>`;
};
function sessionDetailHtml(s) {
  const t = s.turn;
  return `<div class="sd">
    ${t ? `<div class="sd__block"><span class="lbl">Prompt</span><p class="sd__prompt">${esc(t.prompt)}</p></div>` : s.prompt ? `<div class="sd__block"><span class="lbl">Latest prompt</span><p class="sd__prompt">${esc(s.prompt)}</p></div>` : ''}
    <div class="sd__block"><span class="lbl">Models and tokens · this session</span>${modelsHtml(s.models)}</div>
    <div class="sd__block"><span class="lbl">Timeline of this turn · newest first</span>${timelineHtml(s.key, t?.events ?? [])}</div>
  </div>`;
}
function turnDetailHtml(t) {
  const links = (t.cards ?? []).map((id) => cardByKey(cardKeyOf(t.project, id))).filter(Boolean);
  return `<div class="sd">
    <div class="sd__block"><span class="lbl">Prompt</span><p class="sd__prompt">${esc(t.prompt)}</p></div>
    ${links.length ? `<div class="sd__block"><span class="lbl">Cards</span><div class="held">${links.map((c) => `<button type="button" class="link" data-card="${esc(c.key)}"><b>${esc(c.id)}</b>${esc(c.title)}<span class="st st--${esc(c.status)}">${esc(c.status)}</span></button>`).join('')}</div></div>` : ''}
    <div class="sd__block"><span class="lbl">Models and tokens · this turn</span>${modelsHtml(t.models)}</div>
    <div class="sd__block"><span class="lbl">What happened · newest first</span>${turnTimelineHtml(t)}</div>
  </div>`;
}
/** One Live row. now is the clock the panel reads: the pause time while paused, so a frozen row does not tick. */
function nowRowHtml(s, now = Date.now()) {
  const done = !isBusy(s, now);
  const t = s.turn ?? { startedAt: s.lastAt, tools: 0, edits: 0, errors: 0, events: [] };
  const roles = done ? endedTurnRoles(s) : liveTurnRoles(s);
  const open = ui.openSession === s.key;
  const wait = !done && isWaiting(s, now);
  const action = wait ? s.waiting : done ? s.action || 'Turn finished' : s.action || 'starting';
  const time = done ? `finished · ${dur(now - (s.doneAt ?? now))} ago` : dur(now - t.startedAt);
  return `<div class="now ${open ? 'open' : ''} ${wait ? 'wait' : ''} ${done ? 'done' : ''}">
    <button type="button" class="now__row" data-session="${esc(s.key)}" data-k="now-${esc(s.key)}" aria-expanded="${open}" ${done ? 'title="This turn finished. It moves to History in a few seconds."' : ''}>
      <span class="now__l1">${ename(s.source)}${ui.current ? '' : ptag(s.project)}<span class="now__roles">${roles.map((x) => rchip(x.role, x.n)).join('')}</span><span class="now__time">${time}</span>${ICON.chevron}</span>
      <span class="now__l2"><span class="now__action" title="${esc(action)}">${esc(action)}</span><span class="now__n" title="Commands, file edits and errors in this turn">${t.tools - t.edits - t.errors} cmd · ${t.edits} edit${t.errors ? ` · <b>${t.errors} err</b>` : ''}</span></span>
    </button>
    ${open ? `<div class="now__detail">${sessionDetailHtml(s)}</div>` : ''}
  </div>`;
}
/** A finished turn in History: who, where, how long, what it did, what it cost. Expands to its summary. */
function turnRowHtml(t) {
  const id = t.id;
  const open = ui.openTurn === id;
  const tok = sumTokens(t.models);
  const c = t.counts ?? { commands: 0, edits: 0, errors: 0 };
  return `<div class="now turn ${open ? 'open' : ''}">
    <button type="button" class="now__row" data-turn="${esc(id)}" data-k="turn-${esc(id)}" aria-expanded="${open}">
      <span class="now__l1">${ename(t.source)}${ui.current ? '' : ptag(t.project)}<span class="now__roles">${turnRoles(t).map((x) => rchip(x.role, x.n)).join('')}</span><span class="now__time" title="Finished at ${esc(stamp(t.endedAt))}, took ${esc(dur(t.endedAt - t.startedAt))}${t.unfinished ? ' · closed by the next prompt' : ''}">${esc(stampShort(t.endedAt))} · ${dur(t.endedAt - t.startedAt)}</span>${ICON.chevron}</span>
      <span class="now__l2"><span class="now__action turn__prompt" title="${esc(t.prompt)}">${esc(t.prompt)}</span><span class="now__n" title="Commands, file edits, errors and tokens of this turn">${c.commands - c.errors} cmd · ${c.edits} edit${c.errors ? ` · <b>${c.errors} err</b>` : ''}${tok ? ` · ${fmtTokens(tok)}` : ''}</span></span>
    </button>
    ${open ? `<div class="now__detail">${turnDetailHtml(t)}</div>` : ''}
  </div>`;
}
/** What a milestone says in one line. Returns null for events that are not milestones. */
function msText(m) {
  // The role chip sits next to the text, so the text does not repeat the role's name.
  const who = roleById(m.role) ? '' : `${m.role ?? 'agent'} `;
  const id = m.card ? String(m.card).split('/').pop() : null;
  if (m.kind === 'prompt') return { cls: 'prompt', text: `Prompt: ${m.title}` };
  if (m.kind === 'subagent.start') return { cls: '', text: `${who}started${id ? ` on ${id}` : ''}` };
  if (m.kind === 'subagent.stop') {
    const v = m.verdict ?? /VERDICT:\s*(pass|fail)/i.exec(m.detail ?? '')?.[1]?.toLowerCase();
    return v ? { cls: v, text: `${who}verdict: ${v}${id ? ` · ${id}` : ''}` } : { cls: '', text: `${who}finished${id ? ` · ${id}` : ''}` };
  }
  if (m.kind === 'card.move') return { cls: 'move', text: m.title };
  if (m.kind === 'tool.error') return { cls: 'fail', text: `Error: ${m.title}` };
  if (m.kind === 'stop') return { cls: 'dim', text: 'Turn finished' };
  if (m.kind === 'waiting') return { cls: 'wait', text: m.title };
  return null;
}
function recentHtml() {
  const list = state.milestones.filter((m) => actVisible(m) && upToPause(m)).sort((a, b) => b.at - a.at).slice(0, 60);
  if (!list.length) return '<p class="act__empty">Nothing yet. Start a session in one of your editors.</p>';
  let bucket = null;
  return list
    .map((m) => {
      const x = msText(m);
      const b = timeBucket(m.at, panelNow());
      const head = b !== bucket ? `<h4 class="ms__bucket">${b}</h4>` : '';
      bucket = b;
      const target = m.card && cardByKey(m.card) ? `data-card="${esc(m.card)}"` : m.session ? `data-sess="${esc(`${m.source}:${m.session}`)}"` : 'disabled';
      return `${head}<button type="button" class="ms ms--${x.cls}" ${target} title="${esc(x.text)}${m.detail && m.detail !== m.title ? `\n${esc(m.detail)}` : ''}"><time>${clock(m.at, false)}</time>${edot(m.source)}${m.role ? rchip(m.role) : ''}<span class="ms__t">${esc(x.text)}</span>${ui.current ? '' : ptag(m.project)}</button>`;
    })
    .join('');
}
/** The complete stream: time, editor, role, kind, project, model, text. */
function rawHtml() {
  const list = state.events.filter((e) => e.kind !== 'usage' && actVisible(e) && upToPause(e)).slice(-300).reverse();
  if (!list.length) return '<p class="act__empty">Nothing yet.</p>';
  return `<ol class="feed">${list
    .map((e) => {
      const detail = e.detail && e.detail !== e.title && ['prompt', 'response', 'subagent.stop', 'stop', 'run.end', 'tool.error'].includes(e.kind);
      const model = e.model && ['session.start', 'subagent.start', 'subagent.stop', 'response', 'prompt'].includes(e.kind) ? mchip(e.model) : '';
      return `<li class="ev k-${esc(String(e.kind).replace('.', '-'))}"><time>${clock(e.at)}</time><div class="ev__line"><span class="ev__src" style="--c:${SRC[e.source]?.color ?? 'var(--muted)'}">${esc(srcName(e.source))}</span>${e.role ? rchip(e.role) : ''}<span class="ev__kind">${esc(e.kind)}</span>${ui.current ? '' : ptag(e.project)}${model}<span class="ev__title">${esc(e.title)}</span></div>${detail ? `<div class="ev__detail">${esc(e.detail)}</div>` : ''}</li>`;
    })
    .join('')}</ol>`;
}
function liveHtml() {
  const rows = ui.actPaused ? (ui.frozenLive ?? []) : liveRows();
  const now = panelNow();
  const runningN = rows.filter((s) => isBusy(s, now)).length;
  if (!rows.length)
    return `<div class="act__calm"><span class="act__calm-dot" aria-hidden="true"></span><h3>Nothing running right now</h3><p>Turns show up here while they run.</p><button type="button" class="btn btn--sm" data-act="act-history" data-k="calm-history">Open history</button></div>`;
  return `<section class="act__sec act__sec--now"><h3>${runningN ? '<span class="now__pulse" aria-hidden="true"></span>' : ''}Now<i>${runningN}</i>${rows.length > runningN ? `<small>${rows.length - runningN} just finished</small>` : ''}</h3>${rows.map((s) => nowRowHtml(s, now)).join('')}</section>`;
}
function historyHtml() {
  if (ui.raw) return rawHtml();
  const all = historyTurns();
  const list = ui.showAllTurns ? all.slice(0, 100) : all.slice(0, 6);
  const more = all.length > 6 ? `<button type="button" class="col__more" data-act="turns-all" data-k="turns-all">${ui.showAllTurns ? 'Show latest 6' : `Show all (${all.length})`}</button>` : '';
  return `<section class="act__sec"><h3>Finished turns<i>${all.length}</i></h3>${list.length ? list.map(turnRowHtml).join('') + more : '<p class="act__empty">No finished turn yet.</p>'}</section>
    <section class="act__sec"><h3>Recent<small>milestones only</small></h3>${recentHtml()}</section>`;
}
export function renderActivity() {
  const work = $('#work');
  work.classList.toggle('rail', !ui.activityOpen);
  work.classList.toggle('tab-activity', ui.tab === 'activity');
  const waiting = waitingSessions();
  const now = sessions().filter((s) => isBusy(s) && actVisible({ project: s.project, source: s.source }));
  const srcs = activeSources();
  const off = srcs.filter((x) => !srcShown(x)).length;
  const live = ui.actMode === 'live';
  const paused = ui.actPaused;
  setHtml($('#worktabs'), `<button type="button" role="tab" aria-selected="${ui.tab === 'board'}" data-tab="board" data-k="tab-board">${esc(t('dash.tab.board'))}</button><button type="button" role="tab" aria-selected="${ui.tab === 'activity'}" data-tab="activity" data-k="tab-activity">${esc(t('dash.tab.activity'))}<b>${now.length} ${esc(t('dash.tab.now'))}</b>${waiting.length ? `<b class="wait">${waiting.length} ${esc(t('dash.tab.waiting'))}</b>` : ''}</button>`);
  const pauseBtn = live
    ? `<button type="button" class="iconbtn act__pause ${paused ? 'on' : ''}" data-act="act-pause" data-k="act-pause" aria-pressed="${paused}" aria-label="${paused ? 'Resume live updates' : 'Pause live updates'}" title="${paused ? 'Resume live' : 'Pause: freeze the list, new events wait'}">${paused ? ICON.play : ICON.pause}</button>`
    : '';
  setHtml(
    $('#act-head'),
    `<h2>${esc(t('dash.activity.title'))}</h2>
     <div class="seg" role="group" aria-label="Activity view">
       <button type="button" class="seg__b" data-act="act-live" data-k="seg-live" aria-pressed="${live}" title="${live && !paused ? 'Live: only what runs now' : 'Back to live: what runs now'}">Live<i class="seg__dot ${live && !paused ? 'on' : ''}" aria-hidden="true"></i><b>${now.length}</b></button>
       <button type="button" class="seg__b" data-act="act-history" data-k="seg-history" aria-pressed="${!live}" title="Everything that happened">History</button>
     </div>
     <span class="act__gap"></span>
     ${pauseBtn}
     <button type="button" class="btn btn--sm act__filter ${off ? 'on' : ''}" data-open="filter" data-k="act-filter" aria-haspopup="menu" aria-label="Editors shown here${off ? `: ${srcs.length - off} of ${srcs.length}` : ''}" title="Choose the editors shown here">${ICON.filter}${off ? `<span>${srcs.length - off}/${srcs.length}</span>` : ''}</button>
     <button type="button" class="iconbtn act__collapse" data-act="activity-toggle" data-k="act-collapse" aria-label="Collapse the activity panel" title="Collapse to a rail">${ICON.panel}</button>`,
  );
  const n = newSincePause();
  setHtml(
    $('#act-paused'),
    paused
      ? `<span class="act__paused-t">${ICON.pause}<b>Paused</b><span>· <em>${n}</em> new event${n === 1 ? '' : 's'}</span></span>${!live && n ? `<button type="button" class="btn btn--sm" data-act="act-shownew" data-k="act-shownew">Show new</button>` : ''}<button type="button" class="btn btn--sm act__resume" data-act="act-live" data-k="act-resume">Resume live</button>`
      : '',
  );
  setHtml(
    $('#act-waiting'),
    waiting
      .map((s) => `<div class="wrow" title="${esc(s.waiting)}"><span class="wrow__t">${ICON.warn}${esc(t('dash.act.waitingForYou'))}</span>${ename(s.source)}${ptag(s.project)}<span class="wrow__n">${ago(s.waitingAt ?? s.lastAt)}</span><span class="wrow__what">${esc(String(s.waiting).replace(/^Waiting for approval: /, ''))}</span></div>`)
      .join(''),
  );
  const body = $('#act-body');
  const view = `${ui.actMode}${ui.raw ? ':raw' : ''}`;
  setHtml(body, live ? liveHtml() : historyHtml());
  if (body.__view !== view) (body.__view = view), (body.scrollTop = 0);
  setHtml(
    $('#act-foot'),
    live
      ? `<span class="muted">Only what runs now. Finished turns move to History.</span>`
      : `<button type="button" class="switch" role="switch" aria-checked="${ui.raw}" data-act="raw" data-k="raw"><i></i><span>Raw log</span></button><span class="muted">${ui.raw ? 'every event, unfiltered' : 'off: turns and milestones only'}</span>`,
  );
  setHtml($('#act-rail'), `${ICON.panel}<span class="rail__n"><b>${now.length}</b>now</span>${waiting.length ? `<span class="rail__n wait"><b>${waiting.length}</b>waiting</span>` : ''}${paused ? `<span class="rail__n paused" title="Activity is paused">${ICON.pause}paused</span>` : ''}<span class="rail__label">Activity</span>`);
  $('#act-rail').setAttribute('aria-label', `Open the activity panel: ${now.length} now, ${waiting.length} waiting${paused ? ', paused' : ''}`);
}

// ----- modals: role, card (flow chart), session -----
export function renderModal() {
  const root = $('#modal-root');
  const m = ui.modal;
  if (!m) return void setHtml(root, '');
  const fresh = setHtml(root, `<div class="modal" data-shell="${esc(m.type)}:${esc(m.id)}"><div class="modal__backdrop" data-close-modal></div><div class="modal__box modal__box--${m.type}" id="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1"><header class="modal__head" id="modal-head"></header><div class="modal__body" id="modal-body"></div></div></div>`);
  const view = m.type === 'role' ? roleModal(m) : m.type === 'card' ? cardModal(m) : sessionModal(m);
  if (!view) {
    ui.modal = null;
    return void setHtml(root, '');
  }
  const back = m.back ? `<button type="button" class="btn btn--sm modal__back" data-act="modal-back" data-k="modal-back">← ${esc(roleById(m.back.id)?.title ?? 'Back')}</button>` : '';
  setHtml($('#modal-head'), `${back}<div class="modal__titles">${view.head}</div><button type="button" class="iconbtn" data-close-modal data-k="modal-close" aria-label="Close">${ICON.close}</button>`);
  setHtml($('#modal-body'), view.body);
  if (fresh) $('#modal-box').focus();
}
function roleModal(m) {
  const r = roleById(m.id);
  if (!r) return null;
  const st = roleStatus(r);
  const list = instances(r);
  const rows = list
    .map((i) => {
      const c = i.card && cardByKey(i.card);
      const task = c ? `<button type="button" class="link" data-card="${esc(c.key)}" data-from-role="${esc(r.id)}"><b>${esc(c.id)}</b>${esc(c.title)}</button>` : `<span class="muted">${esc(i.s.turn?.prompt ?? i.s.last ?? 'no card')}</span>`;
      const model = i.model ? mchip(i.model) : `<span class="muted">not reported by ${esc(srcName(i.s.source))}</span>`;
      return `<tr><td data-l="Project">${ptag(i.s.project)}</td><td data-l="Editor">${ename(i.s.source)}</td><td data-l="Model">${model}</td><td data-l="Task">${task}</td><td data-l="Doing now" class="mono">${esc(doingNow(i))}</td><td data-l="Running for" class="mono num">${dur(Date.now() - i.startedAt)}</td></tr>`;
    })
    .join('');
  const busyKeys = new Set(list.map((i) => i.card));
  const held = st.held.filter((c) => !busyKeys.has(c.key));
  const table = list.length
    ? `<div class="tablewrap"><table class="itable"><thead><tr><th>Project</th><th>Editor</th><th>Model</th><th>Task</th><th>Doing now</th><th>Running for</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<p class="modal__none">${r.main ? 'The main agent is not working on its own in any session right now.' : 'No instance of this role is working right now.'}</p>`;
  return {
    head: `<p class="modal__sub"><span class="rchip" style="--c:${esc(r.color)}">${esc(r.short)}</span>${esc(st.text)}</p><h3 id="modal-title">${esc(r.title)} · ${st.n ? `${st.n} active` : 'idle'}</h3>`,
    body: `<div><span class="lbl">${r.main ? 'Sessions where the main agent is working on its own' : 'Instances running right now'}</span>${table}</div>
      <div class="facts">
        <div class="facts__wide"><span class="lbl">Cards it holds while idle</span>${held.length ? `<div class="held">${held.map((c) => `<button type="button" class="link" data-card="${esc(c.key)}" data-from-role="${esc(r.id)}">${ptag(projectById(c.pid)?.path)}<b>${esc(c.id)}</b>${esc(c.title)}<span class="st st--${esc(c.status)}">${esc(c.status)}</span></button>`).join('')}</div>` : '<span class="muted">none</span>'}</div>
        <div><span class="lbl">Last seen</span><b>${st.n ? 'now' : st.last ? ago(st.last.at) : 'not yet'}</b></div>
        <div><span class="lbl">Recommended model level</span><b>${esc(r.level ?? (r.main ? 'your session model' : 'not set'))}</b></div>
        <div><span class="lbl">Edits code</span><b>${esc(r.edits)}</b></div>
      </div>`,
  };
}
function sessionModal(m) {
  const s = state.sessions.get(m.id);
  if (!s) return null;
  return {
    head: `<p class="modal__sub">${edot(s.source)}${ptag(s.project)}<span>${isBusy(s) ? 'turn in progress' : `last activity ${ago(s.lastAt)}`} · ${plural(s.prompts, 'prompt')} · ${plural(s.tools, 'tool call')} · ${plural(s.edits, 'edit')} · ${plural(s.errors, 'error')}</span></p><h3 id="modal-title">${esc(srcName(s.source))} session</h3>`,
    body: sessionDetailHtml(s),
  };
}
/** Orthogonal polyline with rounded corners. */
function roundedPath(pts, r = 8) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    const [px, py] = pts[i - 1];
    const nx = pts[i + 1];
    if (!nx) {
      d += ` L${x} ${y}`;
      break;
    }
    const d1 = Math.hypot(x - px, y - py);
    const d2 = Math.hypot(nx[0] - x, nx[1] - y);
    const rr = Math.min(r, d1 / 2, d2 / 2);
    d += ` L${x - ((x - px) / d1) * rr} ${y - ((y - py) / d1) * rr} Q${x} ${y} ${x + ((nx[0] - x) / d2) * rr} ${y + ((nx[1] - y) / d2) * rr}`;
  }
  return d;
}
/** Where nodes and connectors go. Wide: left to right, returns under the row. Narrow: top to bottom, returns in a side gutter. */
function flowLayout(flow, W) {
  const n = flow.nodes.length;
  const vertical = W < 640;
  const backs = flow.edges.filter((e) => e.back).sort((a, b) => a.a - a.b - (b.a - b.b));
  const skips = flow.edges.filter((e) => !e.back && e.b - e.a > 1);
  const svg = ['<defs><marker id="fa" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path class="fa" d="M0 .5 8 4 0 7.5Z"/></marker><marker id="far" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path class="far" d="M0 .5 8 4 0 7.5Z"/></marker></defs>'];
  const steps = (e) => e.steps.join(', ');
  let rects, width, height;
  if (!vertical) {
    const NW = 178, NH = 118, GAP = 58, X0 = 30;
    const top = 8 + skips.length * 24;
    rects = flow.nodes.map((_, i) => ({ x: X0 + i * (NW + GAP), y: top, w: NW, h: NH }));
    width = X0 + n * NW + (n - 1) * GAP + 4;
    height = top + NH + (backs.length ? 26 + backs.length * 28 : 8);
    const cy = top + NH / 2;
    svg.push(`<circle class="fstart" cx="8" cy="${cy}" r="4.5"/><path class="fe" d="M13 ${cy}H${X0 - 3}" marker-end="url(#fa)"/>`);
    for (const e of flow.edges) {
      const A = rects[e.a], B = rects[e.b];
      if (!e.back && e.b === e.a + 1) {
        svg.push(`<path class="fe" d="M${A.x + NW} ${cy}H${B.x - 3}" marker-end="url(#fa)"/><text class="fstep" x="${(A.x + NW + B.x) / 2}" y="${cy - 7}" text-anchor="middle">${steps(e)}</text>`);
      } else if (!e.back) {
        const y = top - 14 - skips.indexOf(e) * 24;
        const fx = A.x + NW / 2 + 30, tx = B.x + NW / 2 - 30;
        svg.push(`<path class="fe" d="${roundedPath([[fx, top], [fx, y], [tx, y], [tx, top - 3]])}" marker-end="url(#fa)"/><text class="fstep" x="${(fx + tx) / 2}" y="${y - 5}" text-anchor="middle">${steps(e)}</text>`);
      } else {
        const k = backs.indexOf(e);
        const y = top + NH + 24 + k * 28;
        const fx = A.x + NW / 2 - 14 - k * 10, tx = B.x + NW / 2 + 14 + k * 10;
        const label = `${steps(e)} · ${e.label}`;
        const lw = label.length * 6.5 + 14;
        svg.push(`<path class="fe fe--back" d="${roundedPath([[fx, top + NH], [fx, y], [tx, y], [tx, top + NH + 3]])}" marker-end="url(#far)"/><rect class="flabel__bg" x="${(fx + tx) / 2 - lw / 2}" y="${y - 9}" width="${lw}" height="18" rx="9"/><text class="flabel" x="${(fx + tx) / 2}" y="${y + 3.5}" text-anchor="middle">${esc(label)}</text>`);
      }
    }
  } else {
    const side = [...backs, ...skips];
    const gutter = side.length ? 36 + (side.length - 1) * 18 : 0;
    const NW = W - gutter, NH = 98, GAP = 30, top = 24;
    rects = flow.nodes.map((_, i) => ({ x: 0, y: top + i * (NH + GAP), w: NW, h: NH }));
    width = W;
    height = top + n * NH + (n - 1) * GAP + 6;
    svg.push(`<circle class="fstart" cx="22" cy="7" r="4.5"/><path class="fe" d="M22 12V${top - 3}" marker-end="url(#fa)"/>`);
    for (const e of flow.edges) {
      const A = rects[e.a], B = rects[e.b];
      if (!e.back && e.b === e.a + 1) {
        svg.push(`<path class="fe" d="M22 ${A.y + NH}V${B.y - 3}" marker-end="url(#fa)"/><text class="fstep" x="32" y="${(A.y + NH + B.y) / 2 + 4}">${steps(e)}</text>`);
      } else {
        const k = side.indexOf(e);
        const x = NW + 13 + k * 18;
        const fy = A.y + NH / 2 + (e.back ? -14 : 14), ty = B.y + NH / 2 + (e.back ? 14 : -14);
        svg.push(`<path class="fe ${e.back ? 'fe--back' : ''}" d="${roundedPath([[NW, fy], [x, fy], [x, ty], [NW + 3, ty]])}" marker-end="url(#${e.back ? 'far' : 'fa'})"/><text class="${e.back ? 'flabel' : 'fstep'}" transform="translate(${x + 7} ${(fy + ty) / 2}) rotate(90)" text-anchor="middle">${esc(e.back ? e.label : steps(e))}</text>`);
      }
    }
  }
  return { vertical, rects, width, height, svg: `<svg class="flow__svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">${svg.join('')}</svg>` };
}
const LEGACY = 'totals, recorded before 0.11';
function flowChartHtml(card, flow, W, sel) {
  const L = flowLayout(flow, W);
  const live = activeCardKeys().has(card.key);
  const nodes = flow.nodes
    .map((n, i) => {
      const r = L.rects[i];
      const end = n.stage === 'done' || n.stage === 'cancelled';
      const cur = !flow.closed && n.stage === card.status;
      const lastV = n.visits.at(-1);
      const models = Object.keys(n.models);
      const roles = n.roles.length ? n.roles : [COL_OWNER[n.stage]].filter(Boolean);
      const inner = end
        ? `<span class="fnode__head"><b>${esc(n.stage)}</b><time title="${stamp(lastV.at)}">${stampShort(lastV.at)}</time></span>
           <span class="fnode__who">${rchip(lastV.by)}<span class="muted">${n.stage === 'done' ? 'closed it' : 'cancelled it'}</span></span>
           <span class="fnode__models">${esc(lastV.note ?? '')}</span>
           <span class="fnode__nums">total <b>${dur(flow.total)}</b> · <b>${fmtTokens(cardTokens(card))}</b> tok</span>`
        : `<span class="fnode__head"><b>${esc(n.stage)}</b>${n.visits.length > 1 ? `<i>${n.visits.length} visits</i>` : ''}${cur ? `<i class="now">${live ? 'working' : 'here now'}</i>` : ''}<time title="${stamp(n.visits[0].at)}">${stampShort(n.visits[0].at)}</time></span>
           <span class="fnode__who">${roles.map((x) => rchip(x)).join('')}${n.srcs.map(edot).join('')}${n.roles.length ? '' : '<span class="muted">no work recorded</span>'}</span>
           <span class="fnode__models"${n.legacy ? ` title="Tokens and models are the ${LEGACY}"` : ''}>${models.length ? esc(models.map(modelName).join(', ')) : 'no model reported'}</span>
           <span class="fnode__nums"><b>${fmtTokens(n.tokens)}</b> tok${n.legacy ? ' <span class="muted">(totals)</span>' : ''} · <b>${dur(n.time)}</b></span>`;
      return `<button type="button" class="fnode st--${esc(n.stage)} ${end ? 'end' : ''} ${cur ? 'cur' : ''} ${cur && live ? 'live' : ''} ${sel === n.stage ? 'sel' : ''}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px" data-node="${esc(n.stage)}" data-k="fn-${esc(n.stage)}" aria-pressed="${sel === n.stage}" title="Show the details of this stage">${inner}</button>`;
    })
    .join('');
  return `<div class="flow ${L.vertical ? 'v' : 'h'}" style="width:${L.width}px;height:${L.height}px" role="group" aria-label="Journey of ${esc(card.id)}: ${esc(flow.path)}">${L.svg}${nodes}</div>`;
}
const commentHtml = (c) => `<article class="comment"><header>${roleName(canonRole(c.author))}<span>${esc(new Date(c.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span></header><p>${esc(c.text)}</p></article>`;
function modelRowsHtml(models) {
  const list = Object.entries(models ?? {}).sort((a, b) => tokTotal(b[1]) - tokTotal(a[1]));
  return list.length ? list.map(([m, t]) => `<div class="urow">${mchip(m)}<span>${fmtTokens(tokTotal(t))} tokens</span></div><div class="usub">${tokBreakdown(t)}</div>`).join('') : '<span class="muted">no model reported</span>';
}
/** Everything about one stage: who moved the card there and why, who worked, what was written, how it left. */
function nodeDetailHtml(flow, stage) {
  const n = flow.nodes.find((x) => x.stage === stage);
  if (!n) return '<p class="fdetail__hint">Select a stage in the chart to see who moved the card there and why, what was written at that step, and its models and tokens.</p>';
  const end = stage === 'done' || stage === 'cancelled';
  const visits = n.visits
    .map((v, k) => {
      const back = v.exit && flow.nodes.findIndex((x) => x.stage === v.exit.to) < flow.nodes.findIndex((x) => x.stage === stage);
      const worked = v.work.roles.length ? `${v.work.roles.map((x) => rchip(x)).join('')}${v.work.editors.map(ename).join('')}` : n.legacy && !v.hasWork ? `<span class="muted">${LEGACY}: see the stage totals</span>` : '<span class="muted">nobody yet</span>';
      const models = n.legacy && !v.hasWork ? `<span class="muted">${LEGACY}: see the stage totals</span>` : modelRowsHtml(v.work.models);
      return `<article class="visit">
        <header><b>${n.visits.length > 1 ? `Visit ${k + 1} · ` : ''}step ${v.i + 1}</b><span>${stamp(v.at)}${end ? '' : ` → ${v.exit ? stamp(v.end) : 'now'} · ${dur(v.end - v.at)}`}</span></header>
        <dl>
          <dt>${v.from ? 'Moved here' : 'Created'}</dt><dd>${v.from ? `from <span class="st st--${esc(v.from)}">${esc(v.from)}</span> ` : ''}by ${roleName(v.by)}${v.note ? ` · ${esc(v.note)}` : ''}</dd>
          ${end ? '' : `<dt>Worked here</dt><dd>${worked}</dd>
          <dt>Models</dt><dd class="models">${models}</dd>`}
          <dt>Written here</dt><dd>${v.comments.length ? `<div class="comments">${v.comments.map(commentHtml).join('')}</div>` : '<span class="muted">no comments at this step</span>'}</dd>
          ${v.exit ? `<dt>Left</dt><dd class="${back ? 'rej' : ''}">${back ? 'sent back ' : ''}to <span class="st st--${esc(v.exit.to)}">${esc(v.exit.to)}</span> by ${roleName(v.exit.by)}${v.exit.note ? ` · ${esc(v.exit.note)}` : ''}</dd>` : ''}
        </dl>
      </article>`;
    })
    .join('');
  const legacy = n.legacy ? `<div class="visit"><header><b>Stage totals</b><span>${LEGACY}</span></header><dl><dt>Worked here</dt><dd>${n.roles.map((x) => rchip(x)).join('') || '<span class="muted">not recorded</span>'}</dd><dt>Models</dt><dd class="models">${modelRowsHtml(n.models)}</dd></dl></div>` : '';
  return `<h4><span class="st st--${esc(stage)}">${esc(stage)}</span>${end ? '' : `<span class="muted">${plural(n.visits.length, 'visit')} · ${fmtTokens(n.tokens)} tokens${n.legacy ? ' (totals)' : ''} · ${dur(n.time)}</span>`}</h4>${legacy}${visits}`;
}
function cardModal(m) {
  const c = cardByKey(m.id);
  if (!c) return null;
  const p = projectById(c.pid);
  const flow = cardFlow(c);
  const total = TOK_KEYS.reduce((a, k) => ((a[k] = Object.values(c.tokens ?? {}).reduce((n, t) => n + (t[k] ?? 0), 0)), a), {});
  const W = Math.max(260, ($('#modal-body')?.clientWidth ?? 900) - 38);
  const live = activeCardKeys().has(c.key);
  const sec = (id, title, n, inner) => `<details class="sec" data-sec="${id}" ${ui.openSecs.has(id) ? 'open' : ''}><summary>${ICON.chevron}<span>${title}</span>${n === null ? '' : `<i>${n}</i>`}</summary><div class="sec__body">${inner}</div></details>`;
  const history = [...(c.history ?? [])]
    .reverse()
    .map((h) => `<li><span class="st st--${esc(h.to)}">${esc(h.to)}</span><span>${h.from ? `from ${esc(h.from)} · ` : 'created · '}${roleName(canonRole(h.by))}${h.note ? ` · ${esc(h.note)}` : ''}</span><time>${stamp(+new Date(h.at))}</time></li>`)
    .join('');
  const assignee = c.assignee ? rchip(canonRole(c.assignee)) : '<span class="muted">nobody</span>';
  return {
    head: `<p class="modal__sub">${ptag(p?.path)}<span class="mono">${esc(c.id)}</span><span class="st st--${esc(c.status)}">${esc(c.status)}</span>${live ? '<span class="livetag">being worked on now</span>' : ''}</p><h3 id="modal-title">${esc(c.title)}</h3>`,
    body: `<div class="csum">
        <div><span class="lbl">Total time</span><b>${dur(flow.total)}</b></div>
        <div><span class="lbl">Tokens</span><b>${fmtTokens(cardTokens(c))}</b></div>
        <div><span class="lbl">Rejections</span><b class="${c.rejections ? 'rej' : ''}">${Number(c.rejections) || 0}</b></div>
        <div><span class="lbl">${openCard(c) ? 'With' : 'Closed by'}</span>${assignee}</div>
        <div class="csum__path"><span class="lbl">Path</span><span class="mono">${esc(flow.path || c.status).replace(/↩/g, '<b class="rej">↩</b>')}</span></div>
      </div>
      ${flow.nodes.length ? `<div class="flowwrap">${flowChartHtml(c, flow, W, m.node)}</div>
      <div class="fdetail ${m.node ? 'open' : ''}" id="fdetail" aria-live="polite">${nodeDetailHtml(flow, m.node)}</div>` : '<p class="muted">No moves recorded yet.</p>'}
      <div class="secs">
        ${sec('desc', 'Description', null, c.description ? `<p class="prose">${esc(c.description)}</p>` : '<p class="muted">No description.</p>')}
        ${sec('acc', 'Acceptance criteria', c.acceptance?.length ?? 0, c.acceptance?.length ? `<ul class="criteria">${c.acceptance.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : '<p class="muted">No acceptance criteria.</p>')}
        ${sec('tok', 'Tokens by model', Object.keys(c.tokens ?? {}).length, `<p class="usub">total ${fmtTokens(cardTokens(c))} · ${tokBreakdown(total)}</p>${modelRowsHtml(c.tokens)}<p class="usub">Counted while the card is open, for every role.</p>`)}
        ${sec('com', 'Comments', c.comments?.length ?? 0, c.comments?.length ? `<div class="comments">${[...c.comments].reverse().map(commentHtml).join('')}</div>` : '<p class="muted">No comments yet.</p>')}
        ${sec('hist', 'Raw history', c.history?.length ?? 0, history ? `<ol class="history">${history}</ol>` : '<p class="muted">No history.</p>')}
      </div>
      <p class="modal__foot">The board moves on its own as roles start and finish in your editors. devcrew only watches.</p>`,
  };
}
