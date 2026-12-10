// Settings: edit roles on a project or on a custom panel blueprint, then sync editors.
import { loadLocale, t, tf } from './i18n.js';
import { hooks, panelById, state } from './model.js';

const KIRO_TOOLS = ['read', 'write', 'shell', 'web', '@devcrew'];
const LEVELS = ['', 'strong', 'balanced', 'light'];
const HEX = /^#[0-9a-fA-F]{3,8}$/;
const CUSTOM_TEAM = 'custom';
const DEFAULT_PANEL_NAMES = new Set(['Novo painel', 'New panel']);

async function call(method, path, body) {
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
  if (opts.panelId) {
    S.mode = 'panel';
    S.panelId = opts.panelId;
    S.pid = null;
    const rawName = panelById(opts.panelId)?.name?.trim() ?? '';
    S.panelNameDraft = DEFAULT_PANEL_NAMES.has(rawName) ? '' : rawName;
  } else {
    S.mode = 'project';
    S.panelId = null;
    if (!S.pid || !list.some((p) => p.id === S.pid)) {
      S.pid = (state.ui?.current && list.some((p) => p.id === state.ui.current) ? state.ui.current : list[0]?.id) ?? null;
    }
    const panel = state.ui?.panelId ? panelById(state.ui.panelId) : null;
    if (!S.pid && panel?.teamTemplateId === CUSTOM_TEAM) {
      S.mode = 'panel';
      S.panelId = panel.id;
    }
  }
  S.msg = null;
  S.report = null;
  render();
  if (!S.dlg.open) S.dlg.showModal();
  load();
}

async function load() {
  if (S.mode === 'panel' ? !S.panelId : !S.pid) return render();
  S.busy = true;
  render();
  try {
    S.roles = (await call('GET', `${rolesApiBase()}/roles`)).roles;
    const keep = S.sel && S.roles.find((r) => r.id === S.sel);
    S.sel = keep ? keep.id : (S.roles[0]?.id ?? null);
    S.draft = keep || S.roles[0] ? { ...(keep || S.roles[0]) } : null;
  } catch (e) {
    S.msg = { bad: true, text: e.message };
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

function editor() {
  const d = S.draft;
  if (!d) return h('div', { class: 'set-empty', text: S.roles.length ? t('settings.emptyPickRole') : t('settings.emptyNoRoles') });
  const set = (k) => (e) => {
    d[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'color' && HEX.test(d.color)) S.dlg.querySelector('.set-swatch')?.style.setProperty('--c', d.color);
  };
  const tools = h('div', { class: 'set-tools' }, KIRO_TOOLS.map((tool) =>
    h('label', { class: 'set-check' }, h('input', { type: 'checkbox', checked: d.kiroTools.includes(tool), onchange: (e) => { d.kiroTools = e.target.checked ? [...new Set([...d.kiroTools, tool])] : d.kiroTools.filter((x) => x !== tool); } }), tool)));
  const swatch = h('i', { class: 'set-swatch' });
  if (HEX.test(d.color)) swatch.style.setProperty('--c', d.color);
  return h('form', { class: 'set-form', onsubmit: (e) => (e.preventDefault(), save()) },
    h('div', { class: 'set-grid' },
      field(t('settings.fieldId'), h('input', { value: d.isNew ? d.id : S.sel, disabled: !d.isNew, required: true, maxlength: 64, pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}', oninput: set('id'), placeholder: t('settings.placeholderId') }), d.isNew ? t('settings.fieldIdHintNew') : t('settings.fieldIdHintRename')),
      field(t('settings.fieldTitle'), h('input', { value: d.title, required: true, maxlength: 60, oninput: set('title'), placeholder: t('settings.placeholderTitle') })),
      field(t('settings.fieldShort'), h('input', { value: d.short, required: true, maxlength: 6, oninput: set('short'), placeholder: t('settings.placeholderShort') })),
      field(t('settings.fieldColour'), h('span', { class: 'set-color' }, swatch, h('input', { value: d.color, required: true, maxlength: 9, oninput: set('color'), placeholder: '#ff8a3d' }))),
      field(t('settings.fieldModel'), h('select', { onchange: set('modelLevel') }, LEVELS.map((l) => h('option', { value: l, selected: d.modelLevel === l ? 'selected' : null, text: l || t('settings.modelNone') })))),
      field(t('settings.fieldAccess'), h('label', { class: 'set-check' }, h('input', { type: 'checkbox', checked: d.readonly, onchange: set('readonly') }), t('settings.accessReadonly'))),
    ),
    field(t('settings.fieldDescription'), h('textarea', { rows: 3, required: true, maxlength: 1000, oninput: set('description'), value: d.description }), t('settings.fieldDescriptionHint')),
    field(t('settings.fieldKiro'), tools, t('settings.fieldKiroHint')),
    field(t('settings.fieldPrompt'), h('textarea', { class: 'set-prompt', rows: 14, required: true, oninput: set('prompt'), value: d.prompt }), t('settings.fieldPromptHint')),
    h('div', { class: 'set-actions' },
      h('button', { type: 'submit', class: 'btn btn--pri', disabled: S.busy, text: d.isNew ? t('settings.createRole') : t('settings.save') }),
      !d.isNew && !d.main ? h('button', { type: 'button', class: 'btn btn--danger', disabled: S.busy, onclick: remove, text: t('settings.delete') }) : null,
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
    return h('button', { type: 'button', class: `set-role${r.id === S.sel && !S.draft?.isNew ? ' on' : ''}`, onclick: () => select(r.id) },
      sw, h('span', { class: 'set-role__t' }, h('b', { text: r.title }), h('small', { text: `${r.short} · ${r.id}` })),
      h('span', { class: 'set-role__m' }, tag, r.modelLevel ? ` · ${r.modelLevel}` : ''));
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
  const hint = panelMode ? t('settings.panelHint') : null;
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
    ? h('label', { class: 'set-panel-name' }, h('span', { class: 'set-panel-name__l', text: t('settings.panelNameLabel') }), h('input', {
        id: 'set-panel-name',
        type: 'text',
        maxlength: 80,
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
          h('aside', { class: 'set-list' },
            panelMode ? h('p', { class: 'set-panel-hint muted', text: hint }) : null,
            h('div', { class: 'set-list__head' }, h('span', { text: tf('settings.rolesCount', { n: S.roles.length }) }), h('button', { type: 'button', class: 'btn btn--sm', disabled: S.busy, onclick: () => ((S.sel = null), (S.draft = blank()), (S.msg = null), render()), text: t('settings.newRole') })),
            items,
            h('button', { type: 'button', class: 'btn set-sync', disabled: S.busy, onclick: runSync, text: S.busy ? t('settings.syncWorking') : t('settings.sync') }),
            h('small', { class: 'set-field__h', text: panelMode ? t('settings.syncHintPanel') : t('settings.syncHintProject') }),
          ),
          h('section', { class: 'set-edit' }, S.msg ? h('p', { class: `set-msg${S.msg.bad ? ' bad' : ''}`, role: 'status', text: S.msg.text }) : null, report, editor()),
        );

  S.dlg.replaceChildren(
    h('header', { class: 'set-head' },
      h('div', { class: 'set-head__titles' }, h('h2', { id: 'set-title', text: title }), panelNameField),
      h('nav', { class: 'set-tabs', role: 'tablist' }, h('button', { type: 'button', role: 'tab', class: 'on', 'aria-selected': 'true', text: t('settings.tabRoles') })),
      projSel,
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('settings.close'), onclick: requestCloseSettings, text: '✕' }),
    ),
    setupBanner,
    body,
    closeGuard,
  );
}