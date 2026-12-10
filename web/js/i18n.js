const LOCALE_KEY = 'devcrew.locale';
let strings = {};
let locale = 'pt';

function detectLocale() {
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (saved === 'en' || saved === 'pt') return saved;
  } catch {}
  const lang = (navigator.language || 'pt').toLowerCase();
  return lang.startsWith('pt') ? 'pt' : 'en';
}

export async function loadLocale(next) {
  locale = next ?? detectLocale();
  try {
    const res = await fetch(`/locales/${locale}.json`);
    strings = res.ok ? await res.json() : {};
  } catch {
    strings = {};
  }
  try {
    localStorage.setItem(LOCALE_KEY, locale);
  } catch {}
  if (typeof document !== 'undefined') document.documentElement.lang = locale === 'pt' ? 'pt-BR' : 'en';
}

/** Inject locale strings synchronously (vitest and tooling). */
export function useLocaleStrings(nextLocale, nextStrings) {
  if (nextLocale === 'en' || nextLocale === 'pt') locale = nextLocale;
  strings = nextStrings && typeof nextStrings === 'object' ? nextStrings : {};
  if (typeof document !== 'undefined') document.documentElement.lang = locale === 'pt' ? 'pt-BR' : 'en';
}

/** Static chrome that does not re-render with the dashboard (splash host, monitor badge). */
export function applyChromeI18n() {
  const ro = document.getElementById('ro');
  if (ro) {
    ro.title = t('dash.chrome.monitorTitle');
    const lab = ro.querySelector('.ro__l');
    if (lab) lab.textContent = t('dash.chrome.monitorLabel');
  }
  const conn = document.getElementById('conn');
  if (conn) {
    conn.title = t('dash.conn.title');
    const span = conn.querySelector('span');
    if (span && !conn.classList.contains('live') && !conn.classList.contains('down')) {
      span.textContent = t('dash.conn.connecting');
    }
  }
  const hub = document.getElementById('hub');
  if (hub) hub.setAttribute('aria-label', t('dash.chrome.hubAria'));
  document.getElementById('chips')?.setAttribute('aria-label', t('dash.chrome.chipsAria'));
  document.getElementById('gauges')?.setAttribute('aria-label', t('dash.chrome.gaugesAria'));
  document.getElementById('floor')?.setAttribute('aria-label', t('dash.chrome.floorAria'));
  document.getElementById('worktabs')?.setAttribute('aria-label', t('dash.chrome.worktabsAria'));
  const boardPanel = document.getElementById('board-panel');
  if (boardPanel) {
    boardPanel.setAttribute('aria-label', t('dash.chrome.boardPanelAria'));
    const h2 = boardPanel.querySelector('.panel__head h2');
    if (h2) h2.textContent = t('dash.tab.board');
  }
  const activity = document.getElementById('activity');
  if (activity) activity.setAttribute('aria-label', t('dash.chrome.activityPanelAria'));
  document.getElementById('act-rail')?.setAttribute('aria-label', t('dash.chrome.actRailAria'));
}

/** Connection badge text for setConn(). */
export function connLabel(cls) {
  const key = { live: 'dash.conn.live', down: 'dash.conn.offline', demo: 'dash.conn.demo' }[cls];
  return key ? t(key) : t('dash.conn.connecting');
}

export function currentLocale() {
  return locale;
}

export function t(key) {
  return strings[key] ?? key;
}

/** Interpolate `{name}` placeholders in locale strings. */
export function tf(key, vars = {}) {
  let s = strings[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** Pluralize using dash.plural.{one|many} keys. */
export function pluralLabel(n, oneKey, manyKey) {
  const key = n === 1 ? oneKey : manyKey;
  return `${n} ${t(key)}`;
}

/** Map common API error strings to locale text. */
export function apiErrorMessage(msg) {
  const s = String(msg ?? '').trim();
  if (s === 'Forbidden.' || s === 'Forbidden') return t('dash.error.forbidden');
  if (s === 'Forbidden host.') return t('dash.error.forbiddenHost');
  return s || t('dash.error.forbidden');
}