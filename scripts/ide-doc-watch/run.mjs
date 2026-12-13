#!/usr/bin/env node
/**
 * Busca documentação oficial das IDEs integradas ao devcrew, compara com a baseline
 * e abre issue no GitHub quando há sinais de mudança que podem quebrar hooks, eventos ou paths.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = join(ROOT, 'scripts/ide-doc-watch');
const CONFIG_PATH = join(DIR, 'config.json');
const BASELINE_PATH = join(DIR, 'baseline.json');

const UA = 'devcrew-ide-doc-watch/1.0 (+https://github.com/wesleyribeirobarbosa/devcrew)';
const FETCH_MS = 45_000;

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const writeBaselineOnly = args.has('--write-baseline');

/** @param {string} html */
function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string} text */
function norm(text) {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** @param {string} text */
function sha(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * @param {string} url
 * @returns {Promise<{ url: string, text: string, status: number }>}
 */
async function fetchDoc(url) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_MS);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain,text/markdown' },
      redirect: 'follow',
    });
    const raw = await res.text();
    const text = res.headers.get('content-type')?.includes('text/html') ? htmlToText(raw) : raw.replace(/\s+/g, ' ').trim();
    return { url, text, status: res.status };
  } finally {
    clearTimeout(t);
  }
}

/**
 * @param {string} haystack
 * @param {string[]} terms
 */
function termHits(haystack, terms) {
  const n = norm(haystack);
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const term of terms) out[term] = n.includes(norm(term));
  return out;
}

/**
 * Procura linguagem de breaking perto de termos monitorados. Cada trecho tem uma chave estável
 * (hash da janela ao redor do padrão) para só reportar o que é NOVO em relação à baseline.
 * @param {string} text
 * @param {string[]} watchTerms
 * @param {string[]} breakingPatterns
 * @param {Set<string>} seen chaves já vistas na baseline
 */
function breakingSnippets(text, watchTerms, breakingPatterns, seen) {
  const n = norm(text);
  /** @type {Array<{ watch: string, pattern: string, excerpt: string, key: string }>} */
  const snippets = [];
  /** @type {Set<string>} */
  const keys = new Set();
  for (const pat of breakingPatterns) {
    const p = norm(pat);
    let idx = n.indexOf(p);
    while (idx !== -1) {
      const slice = n.slice(Math.max(0, idx - 120), Math.min(n.length, idx + p.length + 120));
      idx = n.indexOf(p, idx + p.length);
      // Ruído de bundle JS (ex.: _jsx(_components...)) repete o mesmo texto da página.
      if (slice.includes('_jsx') || slice.includes('children:')) continue;
      const watch = watchTerms.find((w) => slice.includes(norm(w)));
      if (!watch) continue;
      const core = slice.slice(60, 60 + p.length + 60);
      const key = sha(`${watch}|${p}|${core}`).slice(0, 12);
      if (keys.has(key)) continue;
      keys.add(key);
      snippets.push({ watch, pattern: pat, excerpt: slice.slice(0, 280), key });
    }
  }
  return { all: [...keys], fresh: snippets.filter((x) => !seen.has(x.key)).slice(0, 8) };
}

/**
 * @param {import('./config.json')} config
 * @param {Record<string, unknown>} baseline
 */
async function runWatch(config, baseline) {
  /** @type {Array<Record<string, unknown>>} */
  const findings = [];
  /** @type {Record<string, unknown>} */
  const next = { version: config.version, updatedAt: new Date().toISOString(), sources: {} };

  for (const source of config.sources) {
    const chunks = [];
    const usedUrls = [];
    let fetchError = null;
    for (const url of source.urls) {
      try {
        const hit = await fetchDoc(url);
        if (hit.status >= 200 && hit.status < 400 && hit.text.length > 200) {
          chunks.push(hit.text);
          usedUrls.push(hit.url);
        }
      } catch (err) {
        fetchError = err instanceof Error ? err.message : String(err);
      }
    }
    const body = chunks.join('\n\n');
    const finalUrl = usedUrls[0] ?? source.urls[0];

    const prev = baseline.sources?.[source.id] ?? null;
    if (!body) {
      findings.push({
        id: source.id,
        severity: 'high',
        kind: 'fetch_failed',
        editor: source.editor,
        title: source.title,
        message: `Não foi possível baixar a documentação (${fetchError ?? 'nenhuma URL respondeu com conteúdo'}).`,
        urls: source.urls,
      });
      next.sources[source.id] = prev ?? { sha256: null, url: source.urls[0], fetchedAt: null };
      continue;
    }

    const digest = sha(body);
    const required = termHits(body, source.requiredTerms);
    const missing = source.requiredTerms.filter((t) => !required[t]);
    const seen = new Set(prev?.snippetKeys ?? []);
    const { all: snippetKeys, fresh: snippets } = breakingSnippets(body, source.watchTerms ?? [], config.breakingPatterns ?? [], seen);
    const changed = !prev || prev.sha256 !== digest;

    if (prev?.sha256 === digest && prev.snippetKeys) {
      next.sources[source.id] = prev;
    } else {
      next.sources[source.id] = {
        snippetKeys,
        sha256: digest,
        url: finalUrl,
        fetchedAt: new Date().toISOString(),
        required,
        textLength: body.length,
      };
    }

    if (missing.length) {
      findings.push({
        id: source.id,
        severity: 'high',
        kind: 'missing_terms',
        editor: source.editor,
        title: source.title,
        message: `Termos que o devcrew depende não aparecem mais na doc: ${missing.join(', ')}`,
        adapter: source.adapter,
        url: finalUrl,
        missing,
      });
    }

    if (snippets.length) {
      findings.push({
        id: source.id,
        severity: 'medium',
        kind: 'breaking_language',
        editor: source.editor,
        title: source.title,
        message: 'Surgiram trechos NOVOS de depreciação/remoção perto de termos que o devcrew usa (trechos já conhecidos são ignorados).',
        adapter: source.adapter,
        url: finalUrl,
        snippets,
        previousSha: prev?.sha256 ?? null,
        sha256: digest,
      });
    } else if (changed && !missing.length && prev?.sha256) {
      console.log(`[ide-doc-watch] ${source.id}: documentação alterada (sem sinais fortes); baseline atualizada.`);
    }
  }

  return { findings, next };
}

/** @param {Array<Record<string, unknown>>} findings */
function findingsFingerprint(findings) {
  const key = findings
    .map((f) => `${f.id}:${f.kind}:${f.severity}:${(f.snippets ?? []).map((x) => x.key).sort().join(',')}:${(f.missing ?? []).join(',')}`)
    .sort()
    .join('|');
  return sha(key).slice(0, 12);
}

/**
 * @param {import('./config.json')} config
 * @param {Array<Record<string, unknown>>} findings
 * @param {string} fp
 */
function issueBody(config, findings, fp) {
  const lines = [
    '## Monitor de documentação das IDEs (devcrew)',
    '',
    `Execução: ${new Date().toISOString()}`,
    `Fingerprint: \`${fp}\``,
    '',
    'O devcrew depende de hooks, nomes de eventos e paths descritos nestas páginas. Revise se adapters (`src/adapters/*`), `templates/hook.mjs` e `src/server/normalize.ts` precisam de atualização.',
    '',
  ];
  for (const f of findings) {
    lines.push(`### ${f.title} (\`${f.editor}\`) — ${f.severity}`);
    lines.push('');
    lines.push(`- **Tipo:** ${f.kind}`);
    lines.push(`- **Mensagem:** ${f.message}`);
    if (f.url) lines.push(`- **URL:** ${f.url}`);
    if (f.adapter) lines.push(`- **Adapter:** \`${f.adapter}\``);
    if (f.missing) lines.push(`- **Termos ausentes:** ${f.missing.join(', ')}`);
    if (f.snippets) {
      lines.push('- **Trechos:**');
      for (const s of f.snippets) {
        lines.push(`  - \`${s.watch}\` + "${s.pattern}": …${s.excerpt}…`);
      }
    }
    lines.push('');
  }
  lines.push('---');
  lines.push('Gerado por `.github/workflows/ide-doc-watch.yml` (`scripts/ide-doc-watch/run.mjs`).');
  return lines.join('\n');
}

/** @param {import('./config.json')} config */
function openIssue(config, findings, fp) {
  const title = `${config.issueTitlePrefix} possível impacto em integrações (${findings.length} fonte(s)) — ${fp}`;
  const body = issueBody(config, findings, fp);
  if (dryRun) {
    console.log('[dry-run] issue:', title);
    console.log(body);
    return;
  }
  if (!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN) {
    console.warn('Sem GITHUB_TOKEN: issue não criada.');
    console.log(title);
    console.log(body);
    return;
  }
  try {
    const listed = execFileSync('gh', ['issue', 'list', '--label', config.issueLabel, '--state', 'open', '--json', 'title', '--limit', '50'], {
      encoding: 'utf8',
      cwd: ROOT,
    });
    const open = JSON.parse(listed);
    if (open.length) {
      // Já existe alerta aberto: não abre outra (evita uma issue por execução).
      console.log(`Já há ${open.length} issue(s) aberta(s) do monitor; nenhuma nova criada (fingerprint ${fp}).`);
      return;
    }
  } catch {
    // label pode não existir ainda
  }
  execFileSync(
    'gh',
    ['issue', 'create', '--title', title, '--body', body, '--label', config.issueLabel],
    { encoding: 'utf8', cwd: ROOT, stdio: 'inherit' },
  );
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function main() {
  const config = loadJson(CONFIG_PATH);
  let baseline = { version: 1, sources: {} };
  try {
    baseline = loadJson(BASELINE_PATH);
  } catch {}

  const { findings, next } = await runWatch(config, baseline);
  const actionable = findings.filter((f) => f.severity === 'high' || f.severity === 'medium');
  const fp = findingsFingerprint(actionable);

  writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`);

  const baselineChanged = config.sources.some((s) => baseline.sources?.[s.id]?.sha256 !== next.sources[s.id]?.sha256);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `baseline_changed=${baselineChanged ? 'true' : 'false'}\nfindings_count=${actionable.length}\n`);
  }

  console.log(JSON.stringify({ findings: actionable.length, baselineChanged, fp }, null, 2));

  if (writeBaselineOnly) {
    console.log('Baseline gravada em', BASELINE_PATH);
    return;
  }

  if (actionable.length) openIssue(config, actionable, fp);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});