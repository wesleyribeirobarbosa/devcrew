/* Multi-panel hub: splash-like office preview per team template. */
import { hubSummaryHtml, panelHeatmapHtml } from './hub-mission.js';
import { deskSceneSvg } from './floor.js';
import { applyChromeI18n, currentLocale, loadLocale, t, tf } from './i18n.js';
import {
  ago,
  esc,
  envPeer,
  hasPeerEnvironment,
  hubBoardForProject,
  hubEnvFilter,
  hubInboxProjects,
  hubPanelsForFilter,
  hubProjectsForFilter,
  instancesInPanel,
  isBusy,
  loadHubEnvFilter,
  loadSnapshot,
  mountPeerEnvironmentForDashboard,
  openCard,
  panelById,
  panelIsLive,
  panelIsLiveForEnv,
  projectById,
  projectByIdEnv,
  projectName,
  restorePrimaryEnvironmentAfterPeer,
  setHubEnvFilter,
  rolesForHubPanel,
  rolesForTeamTemplate,
  sessions,
  state,
  ui,
  waitingSessions,
} from './model.js';

const CUSTOM_TEAM = 'custom';

function setHtml(el, html) {
  if (!el || el.__html === html) return;
  el.innerHTML = html;
  el.__html = html;
}

const LOGO_SVG = `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#0c0c14"/><rect x="6" y="6" width="9" height="9" rx="2" fill="#ffb22e"/><rect x="17" y="6" width="9" height="9" rx="2" fill="#8b5cff"/><rect x="6" y="17" width="9" height="9" rx="2" fill="#05f5ff"/><rect x="17" y="17" width="9" height="9" rx="2" fill="#b6ff3b"/></svg>`;
const INFO_ICON = `<svg class="hub-ic-info" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7v4.5M8 5.2v.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

let api;
let hubFetch;
let renderAll;
let hubBound = false;
let hubDnDBound = false;
/** @type {string | null} */
let panelCreateBusy = null;
/** @type {string | null} */
let guideTemplateId = null;
/** @type {Map<string, object>} */
const guideCache = new Map();
let guideOpener = null;
let addTeamOpen = false;
let hubHelpOpen = false;
let hubHelpAutoOffered = false;
const HUB_HELP_SEEN_KEY = 'devcrew-hub-help-seen';

function hubHelpSeen() {
  try {
    return localStorage.getItem(HUB_HELP_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markHubHelpSeen() {
  try {
    localStorage.setItem(HUB_HELP_SEEN_KEY, '1');
  } catch {}
}

function renderHubHelp() {
  const shell = document.getElementById('hub-help');
  if (!shell) return;
  if (!hubHelpOpen) {
    shell.hidden = true;
    shell.classList.remove('hub-help--open');
    setHtml(shell, '');
    document.body.classList.remove('hub-help-active');
    return;
  }
  shell.hidden = false;
  document.body.classList.add('hub-help-active');
  setHtml(
    shell,
    `<div class="hub-help__backdrop" data-act="hub-help-close"></div>
    <div class="hub-help__panel" role="dialog" aria-modal="true" aria-labelledby="hub-help-title" tabindex="-1">
      <header class="hub-help__head hub-help__head--simple">
        <h3 id="hub-help-title">${t('hub.helpTitle')}</h3>
        <button type="button" class="iconbtn hub-help__close" data-act="hub-help-close" aria-label="${esc(t('hub.guideClose'))}">×</button>
      </header>
      <p class="hub-help__text">${t('hub.helpText')}</p>
      <footer class="hub-help__foot">
        <button type="button" class="hub-help__ok" data-act="hub-help-close">${t('hub.helpClose')}</button>
      </footer>
    </div>`,
  );
  requestAnimationFrame(() => {
    shell.classList.add('hub-help--open');
    shell.querySelector('.hub-help__panel')?.focus();
  });
}

function openHubHelp() {
  hubHelpOpen = true;
  renderHubHelp();
}

function closeHubHelp() {
  hubHelpOpen = false;
  markHubHelpSeen();
  const shell = document.getElementById('hub-help');
  shell?.classList.remove('hub-help--open');
  setTimeout(() => renderHubHelp(), 200);
}

function maybeOfferHubHelp() {
  if (ui.panelId || hubHelpAutoOffered || hubHelpSeen() || guideTemplateId || addTeamOpen) return;
  hubHelpAutoOffered = true;
  openHubHelp();
}

export function wireHub(deps) {
  api = deps.api;
  if (deps.hubApi) hubFetch = deps.hubApi;
  renderAll = deps.renderAll;
}

function templateMeta(id) {
  return state.teamTemplates.find((x) => x.id === id) ?? { title: id, titlePt: id, description: '', descriptionPt: '', benchmarkRoles: [] };
}

function templateTitle(meta) {
  return currentLocale() === 'pt' ? meta.titlePt || meta.title : meta.title;
}

/** Role id → active instance count (same rules as the floor when the panel is open). */
function roleCountsForPanel(panel, live) {
  const counts = new Map();
  if (!live) return counts;
  const envId = panel.envId ?? 'primary';
  for (const r of rolesForHubPanel(panel)) {
    const n = envId === 'peer' ? 0 : instancesInPanel(r, panel.id).length;
    if (n) counts.set(r.id, n);
  }
  return counts;
}

const DEFAULT_CUSTOM_NAMES = new Set(['Novo painel', 'New panel']);

function panelLabel(p) {
  if (p.teamTemplateId === CUSTOM_TEAM) {
    const name = p.name?.trim();
    if (!name || DEFAULT_CUSTOM_NAMES.has(name)) return t('hub.defaultCustomName');
    return name;
  }
  return templateTitle(templateMeta(p.teamTemplateId));
}

/** Short uppercase label on hub cards (fixed height; full name stays in aria-label). */
function panelCardTitle(p) {
  if (p.teamTemplateId === CUSTOM_TEAM) {
    const name = panelLabel(p);
    const trimmed = name.length > 14 ? `${name.slice(0, 13)}…` : name;
    return trimmed.toUpperCase();
  }
  const key = `hub.cardTitle.${p.teamTemplateId}`;
  const label = t(key);
  return label === key ? p.teamTemplateId.replace(/-/g, ' ').split(/\s+/).map((w) => w.slice(0, 4)).join(' ').toUpperCase() : label;
}

function deskBusyN(role, countByRole, allBusy) {
  return allBusy ? 1 : (countByRole.get(role.id) ?? 0);
}

/** One mini station (same figure SVG as the live dashboard floor). */
function hubDeskHtml(role, busyN, { stagger, index, compact }) {
  const on = busyN > 0;
  const extra = compact ? 'hub-desk--compact' : '';
  const style = `--c:${esc(role.color)}${stagger ? `;--i:${index}` : ''}`;
  const figN = on ? busyN : 0;
  return `<div class="hub-desk ${on ? 'busy' : 'vacant'} ${extra}" style="${style}" title="${esc(role.title)}">
    <div class="hub-desk__scene">${deskSceneSvg(figN)}${busyN > 1 ? `<span class="hub-desk__badge">×${busyN}</span>` : ''}</div>
    <span class="hub-desk__short">${esc(role.short)}</span>
  </div>`;
}

/** Hub card floor: every role of the template, same size, one grid (coordinator included). */
function officeHtmlRoles(roles, countByRole, compact, { allBusy = false, stagger = false } = {}) {
  if (!roles.length) {
    return `<div class="hub-floor hub-floor--empty"><p class="muted">${t('hub.customEmpty')}</p></div>`;
  }
  const desks = roles
    .map((r, i) => hubDeskHtml(r, deskBusyN(r, countByRole, allBusy), { stagger, index: i, compact }))
    .join('');
  return `<div class="hub-floor ${compact ? 'hub-floor--compact' : ''} ${stagger ? 'hub-floor--stagger' : ''}" aria-hidden="true">
    <div class="hub-floor__room">
      <div class="hub-floor__grid">${desks}</div>
    </div>
  </div>`;
}

function officeHtml(teamTemplateId, countByRole, compact, opts) {
  return officeHtmlRoles(rolesForTeamTemplate(teamTemplateId), countByRole, compact, opts);
}

function officeForPanel(panel, compact, opts = {}) {
  const live = panelIsLiveForEnv(panel, panel.envId ?? 'primary');
  return officeHtmlRoles(rolesForHubPanel(panel), roleCountsForPanel(panel, live), compact, {
    stagger: live,
    ...opts,
  });
}

function infoBtn(templateId, className = 'hub-panel__info') {
  return `<button type="button" class="${className} iconbtn" data-act="team-info" data-template="${esc(templateId)}" title="${esc(t('hub.teamInfo'))}" aria-label="${esc(t('hub.teamInfo'))}">${INFO_ICON}</button>`;
}

function panelOpenCardCount(panel) {
  const envId = panel.envId ?? 'primary';
  return (panel.projectIds ?? []).reduce((n, pid) => n + (hubBoardForProject(pid, envId)?.cards ?? []).filter(openCard).length, 0);
}

function panelDoingLabel(panel) {
  const envId = panel.envId ?? 'primary';
  const paths = new Set((panel.projectIds ?? []).map((id) => projectByIdEnv(id, envId)?.path).filter(Boolean));
  const list = envId === 'peer' ? (envPeer()?.sessions ?? []) : sessions();
  const busy = list.filter((s) => s.project && paths.has(s.project) && isBusy(s));
  if (!busy.length) return '';
  const names = [...new Set(busy.map((s) => projectName(s.project)).filter(Boolean))];
  const lead = names.slice(0, 2).join(', ');
  return `<span class="hub-panel__doing" title="${esc(lead)}">${esc(lead)}${busy.length > 1 ? ` · ${busy.length}` : ''}</span>`;
}

function inboxSection() {
  const items = hubInboxProjects();
  if (!items.length) return '';
  const chips = items
    .map((p) => {
      const label = (p.name || p.id).trim();
      return `<span class="hub-inbox__chip" draggable="true" role="button" tabindex="0" data-project-id="${esc(p.id)}" title="${esc(label)}">${esc(label)}</span>`;
    })
    .join('');
  return `<section class="hub__row hub__row--inbox">
    <h2 class="hub__row-title">${t('hub.myProjects')} <span class="hub-inbox__count">${items.length}</span></h2>
    <p class="hub-inbox__lead muted">${t('hub.myProjectsLead')}</p>
    <div class="hub-inbox">${chips}</div>
  </section>`;
}

async function reloadHubState() {
  try {
    const snap = await api('GET', '/api/state');
    loadSnapshot(snap);
  } catch {
    /* best-effort refresh */
  }
  renderAll?.();
}

function bindHubDnD() {
  const hub = document.getElementById('hub');
  if (!hub || hubDnDBound) return;
  hubDnDBound = true;
  hub.addEventListener('dragstart', (ev) => {
    const chip = ev.target.closest('.hub-inbox__chip[data-project-id]');
    if (!chip) return;
    ev.dataTransfer.setData('text/plain', chip.dataset.projectId);
    ev.dataTransfer.effectAllowed = 'move';
    chip.classList.add('hub-inbox__chip--drag');
  });
  hub.addEventListener('dragend', () => {
    hub.querySelectorAll('.hub-inbox__chip--drag').forEach((el) => el.classList.remove('hub-inbox__chip--drag'));
    hub.querySelectorAll('.hub-panel--drop-over').forEach((el) => el.classList.remove('hub-panel--drop-over'));
  });
  hub.addEventListener('dragover', (ev) => {
    const panel = ev.target.closest('.hub-panel[data-panel]:not(.hub-panel--add)');
    if (!panel || panel.dataset.env === 'peer') return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'move';
    panel.classList.add('hub-panel--drop-over');
  });
  hub.addEventListener('dragleave', (ev) => {
    const panel = ev.target.closest('.hub-panel[data-panel]');
    if (panel && !panel.contains(ev.relatedTarget)) panel.classList.remove('hub-panel--drop-over');
  });
  hub.addEventListener('drop', async (ev) => {
    const panel = ev.target.closest('.hub-panel[data-panel]:not(.hub-panel--add)');
    if (!panel || panel.dataset.env === 'peer') return;
    ev.preventDefault();
    ev.stopPropagation();
    panel.classList.remove('hub-panel--drop-over');
    const projectId = ev.dataTransfer.getData('text/plain');
    if (!projectId) return;
    try {
      await api(
        'POST',
        `/api/panels/${encodeURIComponent(panel.dataset.panel)}/projects`,
        { projectId },
        { headers: { 'x-devcrew': 'dashboard' } },
      );
      await reloadHubState();
      const name = state.projects.find((p) => p.id === projectId)?.name ?? projectId;
      const pan = panelById(panel.dataset.panel);
      const panelLabel = pan ? panelCardTitle(pan) : '';
      const { toast } = await import('./view.js');
      toast(tf('hub.projectMoved', { project: name, panel: panelLabel }));
    } catch (e) {
      console.error(e);
      const { toast } = await import('./view.js');
      toast(String(e.message ?? e), true);
    }
  });
}

function addTeamHubCard() {
  return `<article class="hub-panel hub-panel--add">
    <div class="hub-panel__open hub-panel__open--add" role="button" tabindex="0" data-act="add-team-open" aria-haspopup="dialog" aria-label="${esc(t('hub.newTeam'))}">
      <div class="hub-panel__add-body" aria-hidden="true">
        <span class="hub-add-hub__plus">+</span>
        <span class="hub-panel__new-team-label">${t('hub.newTeam')}</span>
      </div>
    </div>
  </article>`;
}

function panelTile(p) {
  const envId = p.envId ?? 'primary';
  const isCustom = p.teamTemplateId === CUSTOM_TEAM;
  const live = panelIsLiveForEnv(p, envId);
  const envBadge = envId === 'peer' ? `<span class="hub-panel__env">${esc(envPeer()?.label ?? t('hub.env.peer'))}</span>` : '';
  const n = p.projectIds?.length ?? 0;
  const openN = panelOpenCardCount(p);
  const title = panelLabel(p);
  const cardTitle = panelCardTitle(p);
  const status = live
    ? `<span class="hub-panel__live">${t('hub.live')}</span>`
    : `<span class="hub-panel__idle">${t('hub.idleBadge')}</span>`;
  const cardStat = openN ? `<span class="hub-panel__cards">${tf('hub.cardOpenCards', { n: openN })}</span>` : '';
  const lastTxt = p.lastActiveAt ? ago(p.lastActiveAt) : '';
  const lastAt = lastTxt
    ? `<time class="hub-panel__when muted" datetime="${esc(String(p.lastActiveAt))}">${esc(lastTxt)}</time>`
    : '';
  const doing = live ? panelDoingLabel(p) : '';
  const roleN = rolesForHubPanel(p).length;
  const roleSlots = roleN > 0 ? roleN : 6;
  const heatClass = openN ? ' hub-panel--has-heat' : '';
  const del =
    envId === 'primary'
      ? `<button type="button" class="hub-panel__delete" data-act="panel-delete" data-id="${esc(p.id)}" aria-label="${esc(t('hub.deletePanel'))}">×</button>`
      : '';
  return `<article class="hub-panel ${live ? 'hub-panel--live' : 'hub-panel--idle'}${heatClass} ${isCustom ? 'hub-panel--custom' : ''} hub-panel--env-${envId}" data-panel="${esc(p.id)}" data-env="${esc(envId)}" data-roles="${roleN}" style="--hub-roles: ${roleSlots}">
    <div class="hub-panel__open" role="button" tabindex="0" data-act="panel-open" data-id="${esc(p.id)}" data-env="${esc(envId)}" aria-label="${esc(t('hub.open'))}: ${esc(title)}">
      <div class="hub-panel__glow" aria-hidden="true"></div>
      <header class="hub-panel__head">
        ${isCustom ? '' : infoBtn(p.teamTemplateId, 'hub-panel__info hub-panel__info--inline')}
        <h2 class="hub-panel__title">${esc(cardTitle)}</h2>
        ${envBadge}
      </header>
      <div class="hub-panel__sub">
        <p class="hub-panel__meta">${n} ${t('hub.projects')}${cardStat ? ` · ${cardStat}` : ''} ${status}</p>
        <span class="hub-panel__status">${doing}${lastAt}</span>
      </div>
      ${openN ? panelHeatmapHtml(p) : ''}
      <div class="hub-panel__floor">${officeForPanel(p, false)}</div>
    </div>
    ${del ? `<button type="button" class="hub-panel__del iconbtn" data-act="panel-delete" data-id="${esc(p.id)}" title="${esc(t('hub.delete'))}" aria-label="${esc(t('hub.delete'))}">×</button>` : ''}
  </article>`;
}

/** Turn reference cells from team docs into safe HTML (markdown links only). */
function refsHtml(raw) {
  if (!raw?.trim()) return `<span class="muted">—</span>`;
  return raw
    .split(/(\[[^\]]+\]\([^)]+\))/g)
    .map((part) => {
      const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (!m) return esc(part);
      const u = m[2].trim();
      if (!/^https?:\/\//i.test(u)) return esc(m[1]);
      return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(m[1])}</a>`;
    })
    .join('');
}

function skillLabel(id) {
  const m = { read: 'read', write: 'write', shell: 'shell', web: 'web', '@devcrew': 'devcrew board' };
  return m[id] ?? id;
}

/** One line on the collapsed row: accountability first, else start of the role description. */
function roleTeaser(r) {
  const acc = r.accountability?.trim();
  if (acc) return acc;
  const d = (r.description ?? '').trim();
  if (!d) return '—';
  const end = d.search(/[.!?]\s/);
  if (end > 0 && end < 130) return d.slice(0, end + 1);
  return d.length > 120 ? `${d.slice(0, 117)}…` : d;
}

function guideRoleRows(guide) {
  const rows = (guide?.roles ?? []).filter((r) => !r.main);
  return rows
    .map((r) => {
      const skills = (r.skills ?? []).map((s) => `<li>${esc(skillLabel(s))}</li>`).join('');
      return `<article class="hub-guide__role" style="--c:${esc(r.color)}">
        <details class="hub-guide__fold">
          <summary class="hub-guide__sum">
            <span class="rchip">${esc(r.short)}</span>
            <span class="hub-guide__sum-main">
              <span class="hub-guide__sum-title">${esc(r.title)}</span>
              <span class="hub-guide__sum-teaser">${esc(roleTeaser(r))}</span>
            </span>
            <span class="hub-guide__sum-cta" aria-hidden="true">${t('hub.guideDetails')}</span>
          </summary>
          <div class="hub-guide__detail">
            ${r.description ? `<p class="hub-guide__desc">${esc(r.description)}</p>` : ''}
            <dl class="hub-guide__meta">
              <div><dt>${t('hub.guideAccountability')}</dt><dd>${esc(r.accountability || '—')}</dd></div>
              ${skills ? `<div><dt>${t('hub.guideSkills')}</dt><dd><ul class="hub-guide__skills">${skills}</ul></dd></div>` : ''}
              <div><dt>${t('hub.guideModel')}</dt><dd>${r.modelLevel ? esc(r.modelLevel) : '—'}</dd></div>
              <div><dt>${t('hub.guideRefs')}</dt><dd class="hub-guide__refs-dd">${refsHtml(r.references)}</dd></div>
            </dl>
            <p class="hub-guide__edits muted">${r.readonly ? t('hub.guideReadonly') : t('hub.guideEdits')}</p>
          </div>
        </details>
      </article>`;
    })
    .join('');
}

function renderTeamGuide() {
  const shell = document.getElementById('hub-guide');
  if (!shell) return;
  if (!guideTemplateId) {
    shell.hidden = true;
    shell.classList.remove('hub-guide--open');
    setHtml(shell, '');
    document.body.classList.remove('hub-guide-active');
    return;
  }
  shell.hidden = false;
  document.body.classList.add('hub-guide-active');
  const meta = templateMeta(guideTemplateId);
  const guide = guideCache.get(guideTemplateId);
  const loading = !guide || guide.loading;
  const body = loading
    ? `<div class="hub-guide__loading"><div class="splash__bar" aria-hidden="true"><i></i></div><p>${t('hub.guideLoading')}</p></div>`
  : `<div class="hub-guide__roles">${guideRoleRows(guide)}</div>
     ${guide.error ? `<p class="hub-guide__err muted">${t('hub.guideError')}</p>` : ''}`;

  setHtml(
    shell,
    `<div class="hub-guide__backdrop" data-act="team-info-close"></div>
    <div class="hub-guide__panel" role="dialog" aria-modal="true" aria-labelledby="hub-guide-title" tabindex="-1">
      <header class="hub-guide__head">
        <div class="hub-guide__brand">${LOGO_SVG}<span>dev<b>crew</b></span></div>
        <div class="hub-guide__titles">
          <h3 id="hub-guide-title">${esc(templateTitle(meta))}</h3>
        </div>
        <button type="button" class="iconbtn hub-guide__close" data-act="team-info-close" aria-label="${esc(t('hub.guideClose'))}">×</button>
      </header>
      <div class="hub-guide__body">${body}</div>
    </div>`,
  );
  requestAnimationFrame(() => {
    shell.classList.add('hub-guide--open');
    shell.querySelector('.hub-guide__panel')?.focus();
  });
}

async function openTeamGuide(templateId, opener) {
  guideTemplateId = templateId;
  guideOpener = opener ?? document.activeElement;
  const prev = guideCache.get(templateId);
  if (!prev) guideCache.set(templateId, { loading: true });
  renderTeamGuide();
  if (prev?.fetched) return;
  try {
    const data = await hubApi('GET', `/api/team-templates/${encodeURIComponent(templateId)}/guide`);
    guideCache.set(templateId, { ...(data.guide ?? { roles: [] }), fetched: true });
  } catch (e) {
    console.error(e);
    guideCache.set(templateId, { roles: [], revisedAt: null, fetched: true, error: true });
  }
  if (guideTemplateId === templateId) renderTeamGuide();
}

function closeTeamGuide() {
  const shell = document.getElementById('hub-guide');
  shell?.classList.remove('hub-guide--open');
  guideTemplateId = null;
  setTimeout(() => renderTeamGuide(), 220);
  guideOpener?.focus?.();
  guideOpener = null;
}

function closeAddTeamPicker() {
  addTeamOpen = false;
  document.body.classList.remove('hub-add-open');
  renderHub();
}

async function createPanelFromTemplate(tid, btn) {
  if (panelCreateBusy || (tid !== CUSTOM_TEAM && state.panels.some((p) => p.teamTemplateId === tid))) return;
  panelCreateBusy = tid;
  if (btn) btn.disabled = true;
  addTeamOpen = false;
  document.body.classList.remove('hub-add-open');
  try {
    const created = await api('POST', '/api/panels', { teamTemplateId: tid }, { headers: { 'x-devcrew': 'dashboard' } });
    const snap = await api('GET', '/api/panels');
    state.panels = snap.panels ?? state.panels;
    if (created.panel?.id) {
      const r = await hubApi('GET', `/api/panels/${encodeURIComponent(created.panel.id)}/roles`);
      state.panelRoles = { ...state.panelRoles, [created.panel.id]: r.roles ?? [] };
      state.rolesRev = (state.rolesRev ?? 0) + 1;
    }
    if (tid === CUSTOM_TEAM && created.panel?.id) {
      renderAll?.();
      const { openSettings } = await import('./settings.js');
      await openSettings({ panelId: created.panel.id, focusName: true, pendingCustomSetup: true });
      return;
    }
    renderAll?.();
  } catch (e) {
    console.error(e);
    const snap = await api('GET', '/api/panels').catch(() => null);
    if (snap?.panels) state.panels = snap.panels;
    renderAll?.();
  } finally {
    panelCreateBusy = null;
  }
}

function buildAddTeamTiles(existing) {
  const official = state.teamTemplates
    .filter((tm) => !existing.has(tm.id))
    .map((tm) => {
      const roleN = tm.benchmarkRoles?.length ?? 6;
      return `<article class="hub-picker-card" style="--hub-roles:${roleN}">
        <header class="hub-picker-card__head">
          <h3 class="hub-picker-card__title">${esc(templateTitle(tm))}</h3>
          ${infoBtn(tm.id, 'hub-picker-card__info')}
        </header>
        <button type="button" class="hub-picker-card__hit" data-act="panel-create" data-template="${esc(tm.id)}">
          <div class="hub-picker-card__floor">${officeHtml(tm.id, new Map(), true)}</div>
          <span class="hub-picker-card__cta">${t('hub.addTeam')}</span>
        </button>
      </article>`;
    })
    .join('');
  const customAdd = `<article class="hub-picker-card hub-picker-card--custom">
        <header class="hub-picker-card__head hub-picker-card__head--solo">
          <h3 class="hub-picker-card__title">${t('hub.customPanel')}</h3>
        </header>
        <button type="button" class="hub-picker-card__hit" data-act="panel-create" data-template="${CUSTOM_TEAM}">
          <div class="hub-picker-card__floor hub-picker-card__floor--text">
            <p class="hub-picker-card__hint muted">${t('hub.customHint')}</p>
          </div>
          <span class="hub-picker-card__cta">${t('hub.customCta')}</span>
        </button>
      </article>`;
  return { official, customAdd, hasOfficial: official.length > 0 };
}

export function renderHub() {
  const root = document.getElementById('hub');
  if (!root) return;
  const onDashboard = !!ui.panelId;
  root.hidden = onDashboard;
  document.body.classList.toggle('app--hub', !onDashboard && document.body.classList.contains('app--ready'));
  document.body.classList.toggle('app--panel', onDashboard);
  if (onDashboard) {
    addTeamOpen = false;
    document.body.classList.remove('hub-add-open', 'hub-guide-active', 'hub-help-active');
    if (hubHelpOpen) {
      hubHelpOpen = false;
      renderHubHelp();
    }
    if (guideTemplateId) {
      guideTemplateId = null;
      renderTeamGuide();
    }
    return;
  }

  const hubPanels = hubPanelsForFilter();
  const active = hubPanels.filter((p) => panelIsLiveForEnv(p, p.envId ?? 'primary'));
  const idle = hubPanels.filter((p) => !panelIsLiveForEnv(p, p.envId ?? 'primary'));
  const existing = new Set(state.panels.map((p) => p.teamTemplateId));
  const envBar = hubEnvFilterBar();
  const { official: addTiles, customAdd, hasOfficial } = buildAddTeamTiles(existing);
  document.body.classList.toggle('hub-add-open', addTeamOpen);

  const addCard = addTeamHubCard();
  const inboxBlock = inboxSection();
  let panelsBlock = '';
  if (active.length) {
    panelsBlock += `<section class="hub__row hub__row--active"><h2 class="hub__row-title">${t('hub.active')}</h2><div class="hub__panels hub__panels--live">${active.map(panelTile).join('')}</div></section>`;
  }
  if (idle.length) {
    panelsBlock += `<section class="hub__row hub__row--idle"><h2 class="hub__row-title">${t('hub.idle')}</h2><div class="hub__panels hub__panels--idle">${idle.map(panelTile).join('')}</div></section>`;
  }
  panelsBlock += `<section class="hub__row hub__row--new"><h2 class="hub__row-title">${t('hub.newSection')}</h2><div class="hub__panels hub__panels--new">${addCard}</div></section>`;

  const addPicker = addTeamOpen
    ? `<div class="hub-picker" role="dialog" aria-modal="true" aria-labelledby="hub-picker-title">
        <button type="button" class="hub-picker__backdrop" data-act="add-team-close" aria-label="${esc(t('hub.guideClose'))}"></button>
        <div class="hub-picker__panel">
          <header class="hub-picker__head">
            <h2 id="hub-picker-title">${t('hub.addTeam')}</h2>
            <p class="muted hub-picker__lead">${t('hub.addTeamLead')}</p>
            <button type="button" class="iconbtn hub-picker__close" data-act="add-team-close" aria-label="${esc(t('hub.guideClose'))}">×</button>
          </header>
          <div class="hub-picker__grid">
            ${hasOfficial ? addTiles : `<p class="muted hub-picker__none">${t('hub.addTeamAllOfficial')}</p>`}
            ${customAdd}
          </div>
        </div>
      </div>`
    : '';

  setHtml(
    root,
    `<div class="hub__bg" aria-hidden="true"></div>
    <div class="hub__inner">
      <header class="hub__bar">
        <div class="hub__bar-brand">${LOGO_SVG}<span class="hub__bar-name">dev<b>crew</b></span></div>
        <span class="hub__bar-spacer" aria-hidden="true"></span>
        ${envBar}
        <button type="button" class="hub__help" data-act="hub-help-open">${t('hub.helpBtn')}</button>
        <label class="hub__lang" title="${esc(t('hub.lang'))}">
          <span class="sr-only">${t('hub.lang')}</span>
          <select id="hub-locale" aria-label="${esc(t('hub.lang'))}">
            <option value="pt"${currentLocale() === 'pt' ? ' selected' : ''}>PT</option>
            <option value="en"${currentLocale() === 'en' ? ' selected' : ''}>EN</option>
          </select>
        </label>
      </header>
      ${hubSummaryHtml()}
      ${inboxBlock}
      ${panelsBlock}
      ${addPicker}
    </div>`,
  );
  renderTeamGuide();
  renderHubHelp();
  bindHubDnD();
  maybeOfferHubHelp();
}

export async function openPanel(id, envId = 'primary') {
  if (envId === 'peer') mountPeerEnvironmentForDashboard();
  else restorePrimaryEnvironmentAfterPeer();
  ui.panelId = id;
  ui.panelEnvId = envId;
  ui.current = null;
  ui.seatSnap = true;
  if (envId !== 'peer') {
    try {
      await api('POST', `/api/panels/${id}/open`, {});
    } catch {}
  }
  renderAll?.();
}

function hubEnvFilterBar() {
  if (!hasPeerEnvironment()) return '';
  const f = hubEnvFilter();
  const pri = state.environments?.primary?.label ?? t('hub.env.primary');
  const peer = envPeer()?.label ?? t('hub.env.peer');
  const btn = (id, label) =>
    `<button type="button" class="hub__env-btn${f === id ? ' is-on' : ''}" data-act="hub-env" data-env="${esc(id)}">${esc(label)}</button>`;
  return `<div class="hub__env" role="group" aria-label="${esc(t('hub.env.filterAria'))}">${btn('all', t('hub.env.all'))}${btn('primary', pri)}${btn('peer', peer)}</div>`;
}

export async function initHub() {
  await loadLocale();
  loadHubEnvFilter();
  if (hubBound) return;
  hubBound = true;
  document.getElementById('hub')?.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const hit = ev.target.closest('[role="button"][data-act]');
    if (!hit || !document.getElementById('hub')?.contains(hit)) return;
    ev.preventDefault();
    hit.click();
  });
  document.getElementById('hub')?.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'team-info') {
      ev.stopPropagation();
      ev.preventDefault();
      return openTeamGuide(btn.dataset.template, btn);
    }
    if (act === 'team-info-close') return closeTeamGuide();
    if (act === 'add-team-open') {
      addTeamOpen = true;
      document.body.classList.add('hub-add-open');
      return renderHub();
    }
    if (act === 'add-team-close') return closeAddTeamPicker();
    if (act === 'hub-help-open') return openHubHelp();
    if (act === 'hub-help-close') return closeHubHelp();
    if (act === 'hub-env') {
      setHubEnvFilter(btn.dataset.env);
      return renderHub();
    }
    if (act === 'panel-open') return openPanel(btn.dataset.id, btn.dataset.env || 'primary');
    if (act === 'panel-create') {
      ev.stopPropagation();
      addTeamOpen = false;
      document.body.classList.remove('hub-add-open');
      const tid = btn.dataset.template;
      return createPanelFromTemplate(tid, btn);
    }
    if (act === 'panel-delete') {
      if (!confirm(t('hub.deleteConfirm'))) return;
      try {
        await api('DELETE', `/api/panels/${btn.dataset.id}`, undefined, { headers: { 'x-devcrew': 'dashboard' } });
        await reloadHubState();
      } catch (e) {
        console.error(e);
      }
    }
  });
  document.getElementById('hub')?.addEventListener('change', async (ev) => {
    if (ev.target.id !== 'hub-locale') return;
    await loadLocale(ev.target.value);
    applyChromeI18n();
    renderAll?.();
    import('./settings.js').then((m) => m.settingsOnLocaleChange?.());
  });
  document.getElementById('hub-guide')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-act="team-info-close"]');
    if (btn || ev.target.matches('.hub-guide__backdrop')) closeTeamGuide();
  });
  document.getElementById('hub-help')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-act="hub-help-close"]');
    if (btn || ev.target.matches('.hub-help__backdrop')) closeHubHelp();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ui.panelId) return;
    if (addTeamOpen) {
      ev.preventDefault();
      return closeAddTeamPicker();
    }
    if (hubHelpOpen) {
      ev.preventDefault();
      return closeHubHelp();
    }
    if (guideTemplateId) {
      ev.preventDefault();
      closeTeamGuide();
    }
  });
}

export function hubApi(method, path, body, opts = {}) {
  if (hubFetch) return hubFetch(method, path, body, opts);
  return fetch(path, {
    method,
    headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  });
}