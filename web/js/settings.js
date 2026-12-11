// Settings: edit roles on a project or on a custom panel blueprint, then sync editors.
import { currentLocale, loadLocale, t, tf } from './i18n.js';
import { esc, hooks, panelById, state, ui } from './model.js';

const KIRO_TOOLS = ['read', 'write', 'shell', 'web', '@devcrew'];
const LEVELS = ['', 'strong', 'balanced', 'light'];
const HEX = /^#[0-9a-fA-F]{3,8}$/;
const CUSTOM_TEAM = 'custom';
const DEFAULT_PANEL_NAMES = new Set(['Novo painel', 'New panel']);

async function call(method, path, body) {
  if (method !== 'GET' && method !== 'HEAD' && ui.readOnlyEnv) {
    throw new Error(t('dash.readOnlyEnv'));
  }
  const headers = { 'x-devcrew': 'dashboard' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

const blank = () => ({ id: '', name: '', title: '', short: '', color: '#8b5cff', description: '', readonly: false, main: false, modelLevel: 'balanced', kiroTools: ['read', 'web', '@devcrew'], prompt: '', isNew: true });

const S = {
  dlg: null,
  mode: 'project',
  pid: null,
  panelId: null,
  panelNameDraft: '',
  roles: [],
  sel: null,
  draft: null,
  busy: false,
  msg: null,
  report: null,
  focusName: false,
  pendingCustomSetup: false,
  setupCommitted: true,
  didSyncOk: false,
  closePrompt: false,
  /** Official benchmark template: roles are read-only in Settings. */
  templateReadonly: false,
};

const projectsWithTeam = () => state.projects.filter((p) => !p.watched);

function benchmarkRoleIds() {
  let tid = 'software-delivery';
  if (S.mode === 'panel') {
    const panel = S.panelId ? panelById(S.panelId) : null;
    if (panel?.teamTemplateId === CUSTOM_TEAM) return new Set();
    tid = panel?.teamTemplateId ?? tid;
  } else if (S.pid) {
    const p = state.projects.find((x) => x.id === S.pid);
    tid = p?.teamTemplateId ?? tid;
  }
  const meta = state.teamTemplates?.find((x) => x.id === tid);
  return new Set(meta?.benchmarkRoles ?? []);
}

function rolesApiBase() {
  if (S.mode === 'panel') return `/api/panels/${encodeURIComponent(S.panelId)}`;
  return `/api/projects/${encodeURIComponent(S.pid)}`;
}

function needsSetupGuard() {
  return S.mode === 'panel' && S.pendingCustomSetup && !S.setupCommitted;
}

function panelIsOfficialTemplate(panelId) {
  const p = panelById(panelId);
  return !!p && p.teamTemplateId !== CUSTOM_TEAM;
}

function templateDisplayName(teamTemplateId) {
  const meta = state.teamTemplates?.find((x) => x.id === teamTemplateId);
  if (!meta) return teamTemplateId;
  return currentLocale() === 'pt' ? meta.titlePt || meta.title : meta.title;
}

async function fetchPanelRoles() {
  const panel = panelById(S.panelId);
  if (!panel) throw new Error('Panel not found');
  const panelUrl = `/api/panels/${encodeURIComponent(S.panelId)}/roles`;
  if (panel.teamTemplateId === CUSTOM_TEAM) return call('GET', panelUrl);
  try {
    return await call('GET', panelUrl);
  } catch {
    return call('GET', `/api/team-templates/${encodeURIComponent(panel.teamTemplateId)}/roles`);
  }
}

function applyRolesList(roles, { template } = {}) {
  S.roles = Array.isArray(roles) ? roles : [];
  if (S.mode === 'panel') S.templateReadonly = !!template || panelIsOfficialTemplate(S.panelId);
  const keep = S.sel && S.roles.find((r) => r.id === S.sel);
  S.sel = keep ? keep.id : (S.roles[0]?.id ?? null);
  S.draft = keep || S.roles[0] ? { ...(keep || S.roles[0]) } : null;
  if (S.mode === 'panel' && S.panelId && S.roles.length) {
    state.panelRoles = { ...state.panelRoles, [S.panelId]: S.roles };
    state.rolesRev = (state.rolesRev ?? 0) + 1;
    hooks.invalidate?.();
  }
}

function panelNeedsSyncToFinish() {
  const panel = S.panelId ? panelById(S.panelId) : null;
  return !!(panel?.projectIds?.length);
}

export function settingsOnLocaleChange() {
  if (S.dlg?.open) render();
}

/** @param {{ panelId?: string, focusName?: boolean, pendingCustomSetup?: boolean }} [opts] */
export async function openSettings(opts = {}) {
  await loadLocale();
  if (ui.readOnlyEnv) {
    const { toast } = await import('./view.js');
    toast(t('dash.readOnlyEnv'), true);
    return;
  }
  if (!S.dlg) {
    S.dlg = h('dialog', { class: 'settings', 'aria-labelledby': 'set-title' });
    S.dlg.addEventListener('click', (e) => {
      if (e.target !== S.dlg) return;
      if (needsSetupGuard()) S.closePrompt = true;
      else S.dlg.close();
      render();
    });
    S.dlg.addEventListener('cancel', (e) => {
      if (!needsSetupGuard()) return;
      e.preventDefault();
      S.closePrompt = true;
      render();
    });
    document.body.append(S.dlg);
  }
  const list = projectsWithTeam();
  S.focusName = !!opts.focusName;
  S.pendingCustomSetup = !!opts.pendingCustomSetup;
  S.setupCommitted = !S.pendingCustomSetup;
  S.didSyncOk = false;
  S.closePrompt = false;
  const dashboardPanel = ui.panelId ? panelById(ui.panelId) : null;
  if (opts.panelId || dashboardPanel) {
    S.mode = 'panel';
    S.panelId = opts.panelId ?? dashboardPanel.id;
    S.pid = null;
    const rawName = panelById(S.panelId)?.name?.trim() ?? '';
    S.panelNameDraft = DEFAULT_PANEL_NAMES.has(rawName) ? '' : rawName;
  } else {
    S.mode = 'project';
    S.panelId = null;
    if (!S.pid || !list.some((p) => p.id === S.pid)) {
      S.pid = (ui.current && list.some((p) => p.id === ui.current) ? ui.current : list[0]?.id) ?? null;
    }
  }
  S.templateReadonly = S.mode === 'panel' && panelIsOfficialTemplate(S.panelId);
  S.msg = null;
  S.report = null;
  const cached = S.mode === 'panel' ? state.panelRoles?.[S.panelId] : null;
  if (cached?.length) applyRolesList(cached, { template: S.templateReadonly });
  else S.roles = [];
  render();
  if (!S.dlg.open) S.dlg.showModal();
  load();
}

async function load() {
  if (S.mode === 'panel' ? !S.panelId : !S.pid) return render();
  S.busy = true;
  render();
  try {
    const data =
      S.mode === 'panel' ? await fetchPanelRoles() : await call('GET', `${rolesApiBase()}/roles`);
    applyRolesList(data.roles, { template: data.template });
    S.msg = null;
  } catch (e) {
    const cached = S.mode === 'panel' ? state.panelRoles?.[S.panelId] : null;
    if (cached?.length) {
      applyRolesList(cached, { template: panelIsOfficialTemplate(S.panelId) });
      S.msg = null;
    } else {
      S.roles = [];
      S.draft = null;
      S.sel = null;
      S.msg = { bad: true, text: e.message };
    }
  }
  S.busy = false;
  render();
  if (S.focusName && S.mode === 'panel') {
    S.focusName = false;
    requestAnimationFrame(() => {
      const el = document.getElementById('set-panel-name');
      el?.focus();
      el?.select();
    });
  }
}

function requestCloseSettings() {
  if (needsSetupGuard()) {
    S.closePrompt = true;
    render();
    return;
  }
  S.dlg.close();
}

async function commitCustomSetup() {
  if (!S.panelId) return;
  const name = (S.panelNameDraft ?? '').trim();
  if (!name) {
    S.msg = { bad: true, text: t('settings.panelNameRequired') };
    S.closePrompt = false;
    render();
    return;
  }
  if (panelNeedsSyncToFinish() && !S.didSyncOk) {
    S.msg = { bad: true, text: t('settings.syncRequired') };
    S.closePrompt = false;
    render();
    return;
  }
  S.busy = true;
  S.msg = null;
  render();
  await savePanelName();
  S.busy = false;
  if (S.msg?.bad) {
    S.closePrompt = false;
    render();
    return;
  }
  S.setupCommitted = true;
  S.pendingCustomSetup = false;
  S.closePrompt = false;
  hooks.invalidate?.();
  S.dlg.close();
}

async function discardPendingPanel() {
  const id = S.panelId;
  S.setupCommitted = true;
  S.pendingCustomSetup = false;
  S.closePrompt = false;
  if (id) {
    try {
      await call('DELETE', `/api/panels/${encodeURIComponent(id)}`);
      state.panels = state.panels.filter((p) => p.id !== id);
      if (state.panelRoles) delete state.panelRoles[id];
    } catch (e) {
      S.msg = { bad: true, text: e.message };
      S.setupCommitted = false;
      S.pendingCustomSetup = true;
      render();
      return;
    }
  }
  hooks.invalidate?.();
  S.dlg.close();
}

async function savePanelName() {
  if (S.mode !== 'panel' || !S.panelId) return;
  const name = (S.panelNameDraft ?? '').trim();
  if (!name) return;
  try {
    const { panel } = await call('PATCH', `/api/panels/${encodeURIComponent(S.panelId)}`, { name });
    const i = state.panels.findIndex((p) => p.id === S.panelId);
    if (i >= 0) state.panels[i] = { ...state.panels[i], ...panel };
    S.panelNameDraft = panel.name;
    hooks.invalidate?.();
    render();
  } catch (e) {
    S.msg = { bad: true, text: e.message };
    render();
  }
}

function select(id) {
  const r = S.roles.find((x) => x.id === id);
  S.sel = id;
  S.draft = r ? { ...r } : null;
  S.msg = null;
  render();
}

async function save() {
  if (S.templateReadonly) return;
  const d = S.draft;
  const id = (d.isNew ? d.id : S.sel)?.trim();
  if (!id) return ((S.msg = { bad: true, text: t('settings.roleIdRequired') }), render());
  S.busy = true;
  render();
  try {
    const { role } = await call('PUT', `${rolesApiBase()}/roles/${encodeURIComponent(id)}`, { ...d, name: d.name || id });
    S.msg = {
      text:
        S.mode === 'panel'
          ? tf('settings.roleSavedPanel', { title: role.title })
          : tf('settings.roleSavedProject', { title: role.title }),
    };
    S.sel = role.id;
    await load();
  } catch (e) {
    S.msg = { bad: true, text: e.message };
    S.busy = false;
    render();
  }
}

async function remove() {
  const r = S.roles.find((x) => x.id === S.sel);
  if (!r || !confirm(tf('settings.roleDeleteConfirm', { title: r.title }))) return;
  S.busy = true;
  render();
  try {
    await call('DELETE', `${rolesApiBase()}/roles/${encodeURIComponent(r.id)}`);
    S.msg = { text: tf('settings.roleDeleted', { title: r.title }) };
    S.sel = null;
    await load();
  } catch (e) {
    S.msg = { bad: true, text: e.message };
    S.busy = false;
    render();
  }
}

async function runSync() {
  S.busy = true;
  S.report = null;
  render();
  try {
    S.report = await call('POST', `${rolesApiBase()}/sync`, {});
    if (S.mode === 'panel' && S.pendingCustomSetup) S.didSyncOk = true;
    S.msg = { text: S.mode === 'panel' ? t('settings.syncOkPanel') : t('settings.syncOkProject') };
  } catch (e) {
    S.msg = { bad: true, text: e.message };
  }
  S.busy = false;
  await load();
}

function field(label, input, hint) {
  return h('label', { class: 'set-field' }, h('span', { class: 'set-field__l', text: label }), input, hint ? h('small', { class: 'set-field__h', text: hint }) : null);
}

/** Markdown links in team doc reference cells → safe HTML. */
function refsHtml(raw) {
  if (!raw?.trim()) return '<span class="muted">—</span>';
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

function roleTagFor(d) {
  const bench = benchmarkRoleIds();
  if (d.main) return t('settings.roleTagMain');
  if (bench.has(d.id)) return t('settings.roleTagBenchmark');
  if (d.readonly) return t('settings.roleTagReadonly');
  return t('settings.roleTagEdits');
}

/** Compact read-only detail for official team templates (all info, fewer controls). */
function editorTemplateView(d) {
  const sw = h('i', { class: 'set-swatch set-swatch--lg' });
  if (HEX.test(d.color)) sw.style.setProperty('--c', d.color);
  const tag = roleTagFor(d);
  const model = d.modelLevel ? d.modelLevel : t('settings.modelNone');
  const tools = (d.kiroTools ?? []).length ? (d.kiroTools ?? []).join(', ') : '—';
  const metaBits = [tag, model, d.readonly ? t('settings.accessReadonlyShort') : t('settings.accessEditsShort')].filter(Boolean);
  const specRow = (label, value) => [h('dt', { text: label }), h('dd', { text: value || '—' })];
  const meta = h(
    'dl',
    { class: 'set-spec__meta' },
    ...specRow(t('settings.specId'), d.id),
    ...specRow(t('settings.specShort'), d.short || '—'),
    ...specRow(t('settings.specTools'), tools),
    ...(d.accountability ? specRow(t('settings.specAccountability'), d.accountability) : []),
  );
  const refsBlock = h('div', { class: 'set-spec__refs' }, h('span', { class: 'set-spec__refs-l', text: t('settings.specRefs') }));
  const refsVal = document.createElement('div');
  refsVal.className = 'set-spec__refs-v';
  refsVal.innerHTML = refsHtml(d.references || '');
  refsBlock.append(refsVal);

  const prompt = (d.prompt ?? '').trim();
  return h('div', { class: 'set-spec' },
    h('header', { class: 'set-spec__head' },
      sw,
      h('div', { class: 'set-spec__titles' },
        h('h3', { class: 'set-spec__title', text: d.title || d.id }),
        h('p', { class: 'set-spec__tags', text: metaBits.join(' · ') }),
      ),
    ),
    d.description
      ? h('p', { class: 'set-spec__desc', text: d.description })
      : null,
    meta,
    refsBlock,
    prompt
      ? h('details', { class: 'set-spec__fold' },
          h('summary', { text: t('settings.specPromptOpen') }),
          h('pre', { class: 'set-spec__prompt', text: prompt }),
        )
      : null,
    d.main ? h('p', { class: 'set-spec__foot muted', text: t('settings.coordinatorNote') }) : null,
  );
}

function editor() {
  const d = S.draft;
  const ro = S.templateReadonly;
  if (!d) return h('div', { class: 'set-empty', text: S.roles.length ? t('settings.emptyPickRole') : t('settings.emptyNoRoles') });
  if (ro) return editorTemplateView(d);
  const set = (k) => (e) => {
    if (ro) return;
    d[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'color' && HEX.test(d.color)) S.dlg.querySelector('.set-swatch')?.style.setProperty('--c', d.color);
  };
  const tools = h('div', { class: 'set-tools' }, KIRO_TOOLS.map((tool) =>
    h('label', { class: 'set-check' }, h('input', { type: 'checkbox', checked: d.kiroTools.includes(tool), onchange: (e) => { d.kiroTools = e.target.checked ? [...new Set([...d.kiroTools, tool])] : d.kiroTools.filter((x) => x !== tool); } }), tool)));
  const swatch = h('i', { class: 'set-swatch' });
  if (HEX.test(d.color)) swatch.style.setProperty('--c', d.color);
  const modelLevel = d.modelLevel ?? '';
  const dis = ro ? { disabled: true, readOnly: true } : {};
  return h('form', { class: `set-form${ro ? ' set-form--ro' : ''}`, onsubmit: (e) => (e.preventDefault(), save()) },
    ro ? h('p', { class: 'set-ro-note muted', text: t('settings.templateReadonlyNote') }) : null,
    h('div', { class: 'set-grid' },
      field(t('settings.fieldId'), h('input', { value: d.isNew ? d.id ?? '' : S.sel ?? '', disabled: ro || !d.isNew, required: !ro, maxlength: 64, pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}', oninput: set('id'), placeholder: t('settings.placeholderId') }), d.isNew ? t('settings.fieldIdHintNew') : t('settings.fieldIdHintRename')),
      field(t('settings.fieldTitle'), h('input', { value: d.title ?? '', required: !ro, maxlength: 60, oninput: set('title'), placeholder: t('settings.placeholderTitle'), ...dis })),
      field(t('settings.fieldShort'), h('input', { value: d.short ?? '', required: !ro, maxlength: 6, oninput: set('short'), placeholder: t('settings.placeholderShort'), ...dis })),
      field(t('settings.fieldColour'), h('span', { class: 'set-color' }, swatch, h('input', { value: d.color ?? '', required: !ro, maxlength: 9, oninput: set('color'), placeholder: '#ff8a3d', ...dis }))),
      field(t('settings.fieldModel'), h('select', { onchange: set('modelLevel'), disabled: ro }, LEVELS.map((l) => h('option', { value: l, selected: modelLevel === l ? 'selected' : null, text: l || t('settings.modelNone') })))),
      field(t('settings.fieldAccess'), h('label', { class: 'set-check' }, h('input', { type: 'checkbox', checked: d.readonly, onchange: set('readonly'), disabled: ro }), t('settings.accessReadonly'))),
    ),
    field(t('settings.fieldDescription'), h('textarea', { rows: 3, required: !ro, maxlength: 1000, oninput: set('description'), value: d.description ?? '', ...dis }), t('settings.fieldDescriptionHint')),
    field(t('settings.fieldKiro'), tools, t('settings.fieldKiroHint')),
    field(t('settings.fieldPrompt'), h('textarea', { class: 'set-prompt', rows: 14, required: !ro, oninput: set('prompt'), value: d.prompt ?? '', ...dis }), t('settings.fieldPromptHint')),
  h('div', { class: 'set-actions' },
      ro
        ? null
        : h('button', { type: 'submit', class: 'btn btn--pri', disabled: S.busy, text: d.isNew ? t('settings.createRole') : t('settings.save') }),
      !ro && !d.isNew && !d.main ? h('button', { type: 'button', class: 'btn btn--danger', disabled: S.busy, onclick: remove, text: t('settings.delete') }) : null,
      d.main ? h('span', { class: 'muted', text: t('settings.coordinatorNote') }) : null,
    ),
  );
}

function render() {
  if (!S.dlg) return;
  const list = projectsWithTeam();
  const panelMode = S.mode === 'panel';
  const panel = panelMode ? panelById(S.panelId) : null;
  const projSel =
    !panelMode && list.length
      ? h('select', { class: 'set-proj', 'aria-label': t('settings.projectAria'), onchange: (e) => ((S.pid = e.target.value), (S.sel = null), (S.report = null), load()) },
          list.map((p) => h('option', { value: p.id, selected: p.id === S.pid ? 'selected' : null, text: p.name })))
      : null;
  const bench = benchmarkRoleIds();
  const items = S.roles.map((r) => {
    const sw = h('i', { class: 'set-swatch' });
    if (HEX.test(r.color)) sw.style.setProperty('--c', r.color);
    const tag = r.main
      ? t('settings.roleTagMain')
      : bench.has(r.id)
        ? t('settings.roleTagBenchmark')
        : r.readonly
          ? t('settings.roleTagReadonly')
          : t('settings.roleTagEdits');
    const compact = S.templateReadonly;
    const metaLine = `${r.modelLevel ? `${tag} · ${r.modelLevel}` : tag}`;
    return h('button', {
      type: 'button',
      class: `set-role${compact ? ' set-role--compact' : ''}${r.id === S.sel && !S.draft?.isNew ? ' on' : ''}`,
      onclick: () => select(r.id),
    },
      sw,
      h('span', { class: 'set-role__t' }, h('b', { text: r.title || r.id }), compact ? null : h('small', { text: `${r.short || '—'} · ${r.id}` })),
      compact ? null : h('span', { class: 'set-role__m', text: metaLine }));
  });

  let report = null;
  if (S.report) {
    if (panelMode && S.report.projects) {
      report = h('div', { class: 'set-report' },
        ...S.report.projects.map((proj) =>
          h('div', { class: 'set-report__proj' },
            h('b', { text: proj.name }),
            h('ul', {}, (proj.changes ?? []).slice(0, 20).map((c) =>
              h('li', { class: `r-${c.result}`, text: `${c.result === 'created' ? '+' : c.result === 'updated' ? '~' : c.result === 'removed' ? '-' : '!'} ${c.file}` })))),
        ),
        (S.report.warnings ?? []).map((w) => h('p', { class: 'bad', text: w })));
    } else {
      const ch = S.report.changes ?? [];
      report = h('div', { class: 'set-report' },
        h('b', { text: ch.length ? tf('settings.reportFilesChanged', { n: ch.length }) : t('settings.reportUpToDate') }),
        h('ul', {}, ch.slice(0, 40).map((c) => h('li', { class: `r-${c.result}`, text: `${c.result === 'created' ? '+' : c.result === 'updated' ? '~' : c.result === 'removed' ? '-' : '!'} ${c.file}${c.note ? `  (${c.note})` : ''}` }))),
        (S.report.warnings ?? []).map((w) => h('p', { class: 'bad', text: w })));
    }
  }

  const emptyPanel = panelMode && !S.panelId;
  const emptyProject = !panelMode && !list.length;
  const title = panelMode ? t('settings.titlePanel') : t('settings.titleProject');
  const hint = panelMode && !S.templateReadonly ? t('settings.panelHint') : null;
  const setupBanner =
    panelMode && needsSetupGuard()
      ? h('div', { class: 'set-setup' },
          h('p', { class: 'set-setup-banner', role: 'status', text: t('settings.pendingSetupHint') }),
          h('button', { type: 'button', class: 'btn btn--pri btn--sm set-setup-done', disabled: S.busy, onclick: commitCustomSetup, text: t('settings.finishSetup') }),
        )
      : null;
  const closeGuard = S.closePrompt
    ? h('div', { class: 'set-guard', role: 'alertdialog', 'aria-labelledby': 'set-guard-title' },
        h('div', { class: 'set-guard__card' },
          h('h3', { id: 'set-guard-title', text: t('settings.closeGuardTitle') }),
          h('p', { text: panelNeedsSyncToFinish() ? t('settings.closeGuardSync') : t('settings.closeGuardBody') }),
          h('div', { class: 'set-guard__actions' },
            h('button', { type: 'button', class: 'btn btn--pri', disabled: S.busy, onclick: commitCustomSetup, text: t('settings.closeGuardSave') }),
            h('button', { type: 'button', class: 'btn btn--danger', disabled: S.busy, onclick: discardPendingPanel, text: t('settings.closeGuardDiscard') }),
            h('button', { type: 'button', class: 'btn', disabled: S.busy, onclick: () => ((S.closePrompt = false), render()), text: t('settings.closeGuardStay') }),
          ),
        ),
      )
    : null;

  const panelNameField = panelMode
    ? S.templateReadonly
      ? h('p', { class: 'set-panel-name__v', text: templateDisplayName(panel?.teamTemplateId) || panel?.name || '' })
      : h('label', { class: 'set-panel-name' }, h('input', {
          id: 'set-panel-name',
          type: 'text',
          maxlength: 80,
          'aria-label': t('settings.panelNameLabel'),
          value: S.panelNameDraft ?? panel?.name ?? '',
          oninput: (e) => {
            S.panelNameDraft = e.target.value;
          },
          onchange: () => savePanelName(),
          placeholder: t('settings.panelNamePlaceholder'),
        }))
    : null;

  const body =
    emptyPanel || emptyProject
      ? h('div', { class: 'set-empty', text: emptyProject ? t('settings.emptyNoProject') : t('settings.emptyUnknownPanel') })
      : h('div', { class: 'set-cols' },
          h('aside', { class: `set-list${S.templateReadonly ? ' set-list--template' : ''}` },
            panelMode && hint ? h('p', { class: 'set-panel-hint muted', text: hint }) : null,
            S.templateReadonly
              ? null
              : h('div', { class: 'set-list__head' },
                  h('span', { text: tf('settings.rolesCount', { n: S.roles.length }) }),
                  h('button', { type: 'button', class: 'btn btn--sm', disabled: S.busy, onclick: () => ((S.sel = null), (S.draft = blank()), (S.msg = null), render()), text: t('settings.newRole') }),
                ),
            items,
            S.templateReadonly
              ? null
              : h('button', { type: 'button', class: 'btn set-sync', disabled: S.busy, onclick: runSync, text: S.busy ? t('settings.syncWorking') : t('settings.sync') }),
            S.templateReadonly
              ? null
              : h('small', { class: 'set-field__h', text: panelMode ? t('settings.syncHintPanel') : t('settings.syncHintProject') }),
          ),
          h('section', { class: 'set-edit' }, S.msg ? h('p', { class: `set-msg${S.msg.bad ? ' bad' : ''}`, role: 'status', text: S.msg.text }) : null, report, editor()),
        );

  const head = h('header', { class: 'set-head' },
    h('div', { class: 'set-head__titles' },
      h('h2', { id: 'set-title', text: title }),
      panelNameField,
      h('nav', { class: 'set-tabs', role: 'tablist' }, h('button', { type: 'button', role: 'tab', class: 'on', 'aria-selected': 'true', text: t('settings.tabRoles') })),
    ),
    projSel,
    h('button', { type: 'button', class: 'iconbtn set-head__close', 'aria-label': t('settings.close'), onclick: requestCloseSettings, text: '✕' }),
  );
  const chunks = [head, setupBanner, body, closeGuard].filter((n) => n instanceof Node);
  S.dlg.replaceChildren(...chunks);
}