// Settings window: the Roles tab lists, edits, creates and deletes `.devcrew/roles/*.md` of a project
// and runs `devcrew sync` for it. Built with DOM APIs and textContent only: role text never becomes markup.
import { state } from './model.js';

const KIRO_TOOLS = ['read', 'write', 'shell', 'web', '@devcrew'];
const LEVELS = ['', 'strong', 'balanced', 'light'];
const HEX = /^#[0-9a-fA-F]{3,8}$/;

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

const S = { dlg: null, pid: null, roles: [], sel: null, draft: null, busy: false, msg: null, report: null };

const projectsWithTeam = () => state.projects.filter((p) => !p.watched);

export function openSettings() {
  if (!S.dlg) {
    S.dlg = h('dialog', { class: 'settings', 'aria-labelledby': 'set-title' });
    S.dlg.addEventListener('click', (e) => e.target === S.dlg && S.dlg.close());
    document.body.append(S.dlg);
  }
  const list = projectsWithTeam();
  if (!S.pid || !list.some((p) => p.id === S.pid)) S.pid = (state.ui?.current && list.some((p) => p.id === state.ui.current) ? state.ui.current : list[0]?.id) ?? null;
  S.msg = null;
  S.report = null;
  render();
  if (!S.dlg.open) S.dlg.showModal();
  load();
}

async function load() {
  if (!S.pid) return render();
  S.busy = true;
  render();
  try {
    S.roles = (await call('GET', `/api/projects/${encodeURIComponent(S.pid)}/roles`)).roles;
    const keep = S.sel && S.roles.find((r) => r.id === S.sel);
    S.sel = keep ? keep.id : (S.roles[0]?.id ?? null);
    S.draft = keep || S.roles[0] ? { ...(keep || S.roles[0]) } : null;
  } catch (e) {
    S.msg = { bad: true, text: e.message };
  }
  S.busy = false;
  render();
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
  if (!id) return ((S.msg = { bad: true, text: 'Give the role an id, for example designer.' }), render());
  S.busy = true;
  render();
  try {
    const { role } = await call('PUT', `/api/projects/${encodeURIComponent(S.pid)}/roles/${encodeURIComponent(id)}`, { ...d, name: d.name || id });
    S.msg = { text: `${role.title} saved. Run "Sync editors" so Claude Code, Grok Build, Kiro, Codex and Antigravity get it.` };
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
  if (!r || !confirm(`Delete the role "${r.title}"? Its file .devcrew/roles/${r.id}.md is removed. Run "Sync editors" afterwards.`)) return;
  S.busy = true;
  render();
  try {
    await call('DELETE', `/api/projects/${encodeURIComponent(S.pid)}/roles/${encodeURIComponent(r.id)}`);
    S.msg = { text: `${r.title} deleted. Run "Sync editors" to update the editors.` };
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
    S.report = await call('POST', `/api/projects/${encodeURIComponent(S.pid)}/sync`, {});
    S.msg = { text: 'Editors synced. Restart them (or reopen the project) to load the changes.' };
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
  if (!d) return h('div', { class: 'set-empty', text: S.roles.length ? 'Pick a role on the left.' : 'No roles yet.' });
  const set = (k) => (e) => {
    d[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'color' && HEX.test(d.color)) S.dlg.querySelector('.set-swatch')?.style.setProperty('--c', d.color);
  };
  const tools = h('div', { class: 'set-tools' }, KIRO_TOOLS.map((t) =>
    h('label', { class: 'set-check' }, h('input', { type: 'checkbox', checked: d.kiroTools.includes(t), onchange: (e) => { d.kiroTools = e.target.checked ? [...new Set([...d.kiroTools, t])] : d.kiroTools.filter((x) => x !== t); } }), t)));
  const swatch = h('i', { class: 'set-swatch' });
  if (HEX.test(d.color)) swatch.style.setProperty('--c', d.color);
  return h('form', { class: 'set-form', onsubmit: (e) => (e.preventDefault(), save()) },
    h('div', { class: 'set-grid' },
      field('Id', h('input', { value: d.isNew ? d.id : S.sel, disabled: !d.isNew, required: true, maxlength: 64, pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}', oninput: set('id'), placeholder: 'designer' }), d.isNew ? 'File name and agent name. Letters, digits, . - _' : 'The id is the file name: create a new role to rename.'),
      field('Title', h('input', { value: d.title, required: true, maxlength: 60, oninput: set('title'), placeholder: 'Designer' })),
      field('Short code', h('input', { value: d.short, required: true, maxlength: 6, oninput: set('short'), placeholder: 'DES' })),
      field('Colour', h('span', { class: 'set-color' }, swatch, h('input', { value: d.color, required: true, maxlength: 9, oninput: set('color'), placeholder: '#ff8a3d' }))),
      field('Model level', h('select', { onchange: set('modelLevel') }, LEVELS.map((l) => h('option', { value: l, selected: d.modelLevel === l ? 'selected' : null, text: l || 'none (advice off)' })))),
      field('Access', h('label', { class: 'set-check' }, h('input', { type: 'checkbox', checked: d.readonly, onchange: set('readonly') }), 'Read only (cannot edit files)')),
    ),
    field('Description', h('textarea', { rows: 3, required: true, maxlength: 1000, oninput: set('description'), value: d.description }), 'The editors read this to decide when to call the role. Say when to use it.'),
    field('Kiro tools', tools, 'Read-only roles never get write.'),
    field('Prompt', h('textarea', { class: 'set-prompt', rows: 14, required: true, oninput: set('prompt'), value: d.prompt }), 'What the role owns, how it works, what it never does and whom it hands work to.'),
    h('div', { class: 'set-actions' },
      h('button', { type: 'submit', class: 'btn btn--pri', disabled: S.busy, text: d.isNew ? 'Create role' : 'Save' }),
      !d.isNew && !d.main ? h('button', { type: 'button', class: 'btn btn--danger', disabled: S.busy, onclick: remove, text: 'Delete' }) : null,
      d.main ? h('span', { class: 'muted', text: 'The Coordinator is the main agent itself: it can be edited, not deleted.' }) : null,
    ),
  );
}

function render() {
  if (!S.dlg) return;
  const list = projectsWithTeam();
  const projSel = h('select', { class: 'set-proj', 'aria-label': 'Project', onchange: (e) => ((S.pid = e.target.value), (S.sel = null), (S.report = null), load()) },
    list.map((p) => h('option', { value: p.id, selected: p.id === S.pid ? 'selected' : null, text: p.name })));
  const items = S.roles.map((r) => {
    const sw = h('i', { class: 'set-swatch' });
    if (HEX.test(r.color)) sw.style.setProperty('--c', r.color);
    return h('button', { type: 'button', class: `set-role${r.id === S.sel && !S.draft?.isNew ? ' on' : ''}`, onclick: () => select(r.id) },
      sw, h('span', { class: 'set-role__t' }, h('b', { text: r.title }), h('small', { text: `${r.short} · ${r.id}` })),
      h('span', { class: 'set-role__m' }, r.main ? 'main' : r.readonly ? 'read only' : 'edits', r.modelLevel ? ` · ${r.modelLevel}` : ''));
  });
  const report = S.report
    ? h('div', { class: 'set-report' },
        h('b', { text: S.report.changes.length ? `${S.report.changes.length} file(s) changed` : 'Everything was already up to date.' }),
        h('ul', {}, S.report.changes.slice(0, 40).map((c) => h('li', { class: `r-${c.result}`, text: `${c.result === 'created' ? '+' : c.result === 'updated' ? '~' : c.result === 'removed' ? '-' : '!'} ${c.file}${c.note ? `  (${c.note})` : ''}` }))),
        S.report.warnings.map((w) => h('p', { class: 'bad', text: w })))
    : null;
  const body = !list.length
    ? h('div', { class: 'set-empty', text: 'No project with a devcrew team yet. Run `devcrew init` inside a project.' })
    : h('div', { class: 'set-cols' },
        h('aside', { class: 'set-list' },
          h('div', { class: 'set-list__head' }, h('span', { text: `${S.roles.length} roles` }), h('button', { type: 'button', class: 'btn btn--sm', disabled: S.busy, onclick: () => ((S.sel = null), (S.draft = blank()), (S.msg = null), render()), text: '+ New role' })),
          items,
          h('button', { type: 'button', class: 'btn set-sync', disabled: S.busy, onclick: runSync, text: S.busy ? 'Working…' : 'Sync editors' }),
          h('small', { class: 'set-field__h', text: 'Writes the roles into Claude Code, Grok Build, Kiro, Codex and Antigravity, like `devcrew sync`.' }),
        ),
        h('section', { class: 'set-edit' }, S.msg ? h('p', { class: `set-msg${S.msg.bad ? ' bad' : ''}`, role: 'status', text: S.msg.text }) : null, report, editor()),
      );
  S.dlg.replaceChildren(
    h('header', { class: 'set-head' },
      h('h2', { id: 'set-title', text: 'Settings' }),
      h('nav', { class: 'set-tabs', role: 'tablist' }, h('button', { type: 'button', role: 'tab', class: 'on', 'aria-selected': 'true', text: 'Roles' })),
      list.length ? projSel : null,
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', onclick: () => S.dlg.close(), text: '✕' }),
    ),
    body,
  );
}
