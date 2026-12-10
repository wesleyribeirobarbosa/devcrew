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
  document.documentElement.lang = locale === 'pt' ? 'pt-BR' : 'en';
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