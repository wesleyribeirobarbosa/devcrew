/**
 * Which models each editor uses and how close each one is to its plan's limit. Everything is
 * read from files the editors already keep on this machine; devcrew never logs in anywhere.
 */
import { copyFileSync, existsSync, readFileSync, openSync, readSync, closeSync, readdirSync, statSync, unlinkSync, mkdtempSync, rmdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export interface Tokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  turns: number;
}

export const noTokens = (): Tokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });

export function addTokens(a: Tokens, b: Partial<Tokens>): Tokens {
  a.input += b.input ?? 0;
  a.output += b.output ?? 0;
  a.cacheRead += b.cacheRead ?? 0;
  a.cacheWrite += b.cacheWrite ?? 0;
  a.turns += b.turns ?? 0;
  return a;
}

export interface Meter {
  label: string;
  /** 0–100. */
  percent: number;
  used?: number;
  limit?: number;
  unit?: string;
  resetsAt?: string | null;
}

export interface EditorLimits {
  /** Plan meters (credits, the 5-hour window…). Empty when the editor keeps none on this machine. */
  meters: Meter[];
  /** The model picked in the editor right now, when it says. */
  model?: string | null;
  updatedAt?: number;
  /** Where the meters came from: Claude Code's status line (live) or the Claude app's saved samples. */
  source?: 'statusline' | 'app';
  /** Why there are no meters, in plain words. */
  note?: string;
}

// ---------- Claude Code transcripts ----------

interface FileState {
  size: number;
  offset: number;
  rest: string;
  /** Usage per API message id: one message is written over several lines, the last one wins. */
  byId: Map<string, { model: string; t: Tokens }>;
  /** The model of the last assistant message read. */
  last: string | null;
}

const files = new Map<string, FileState>();

function readNew(path: string): FileState | null {
  let st;
  try {
    st = statSync(path);
  } catch {
    return null;
  }
  let f = files.get(path);
  if (!f || st.size < f.size) {
    f = { size: 0, offset: 0, rest: '', byId: new Map(), last: null };
    files.set(path, f);
  }
  if (st.size === f.offset) return f;
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(st.size - f.offset);
    readSync(fd, buf, 0, buf.length, f.offset);
    f.offset = st.size;
    f.size = st.size;
    const lines = (f.rest + buf.toString('utf8')).split('\n');
    f.rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.includes('"usage"')) continue;
      try {
        const d = JSON.parse(line);
        const m = d.message;
        if (!m?.usage || !m.model || m.model === '<synthetic>') continue;
        const u = m.usage;
        f.last = m.model;
        f.byId.set(m.id ?? d.uuid, {
          model: m.model,
          t: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, turns: 1 },
        });
      } catch {}
    }
  } finally {
    closeSync(fd);
  }
  return f;
}

function totals(states: (FileState | null)[]): Record<string, Tokens> {
  const out: Record<string, Tokens> = {};
  for (const f of states) {
    if (!f) continue;
    for (const { model, t } of f.byId.values()) addTokens((out[model] ??= noTokens()), t);
  }
  return out;
}

/** Tokens per model for a Claude Code session: its transcript plus its subagents' transcripts. */
export function claudeSessionUsage(transcript: string): Record<string, Tokens> {
  const states = [readNew(transcript)];
  const sub = join(dirname(transcript), basename(transcript, '.jsonl'), 'subagents');
  try {
    for (const name of readdirSync(sub)) if (name.endsWith('.jsonl')) states.push(readNew(join(sub, name)));
  } catch {}
  return totals(states);
}

/** The model of the main transcript's last assistant message (the one in use now, after any `/model`). */
export function lastModel(transcript: string): string | null {
  return readNew(transcript)?.last ?? null;
}
/** The model a single transcript (a subagent's) used most. */
export function mainModel(transcript: string): string | null {
  const t = totals([readNew(transcript)]);
  const best = Object.entries(t).sort((a, b) => b[1].turns - a[1].turns)[0];
  return best?.[0] ?? null;
}

// ---------- Claude Code plan limits (from the status line) ----------

let claudeLimits: EditorLimits = { meters: [] };

/** The JSON Claude Code hands to its status line command. */
export function claudeStatusLine(d: any): boolean {
  const meters: Meter[] = [];
  const rl = d?.rate_limits ?? {};
  const label: Record<string, string> = { five_hour: '5-hour window', seven_day: 'Week' };
  for (const k of ['five_hour', 'seven_day']) {
    const r = rl[k];
    if (r && typeof r.used_percentage === 'number') {
      const reset = typeof r.resets_at === 'number' ? new Date(r.resets_at * 1000).toISOString() : (r.resets_at ?? null);
      meters.push({ label: label[k], percent: r.used_percentage, resetsAt: reset });
    }
  }
  const model = d?.model?.display_name ?? d?.model?.id ?? null;
  const next: EditorLimits = meters.length
    ? { meters, model, updatedAt: Date.now(), source: 'statusline' }
    : { meters: [], model, updatedAt: Date.now(), note: 'Claude Code sends plan limits to the status line only for Pro and Max sign-ins.' };
  const changed = JSON.stringify({ ...next, updatedAt: 0 }) !== JSON.stringify({ ...claudeLimits, updatedAt: 0 });
  claudeLimits = next;
  return changed;
}

// ---------- Claude desktop app (plan usage samples) ----------

/** Where the Claude desktop app keeps plan-usage-history.json, on each system (and Windows seen from WSL). */
function claudeDesktopFiles(): string[] {
  const only = process.env.DEVCREW_EDITORS_DIR;
  if (only) {
    const f = join(only, 'Claude', 'plan-usage-history.json');
    return existsSync(f) ? [f] : [];
  }
  const home = homedir();
  const dirs = [join(home, 'Library', 'Application Support', 'Claude'), join(home, '.config', 'Claude')];
  const local = [process.env.LOCALAPPDATA ?? ''];
  const roaming = [process.env.APPDATA ?? ''];
  try {
    for (const user of readdirSync('/mnt/c/Users')) {
      local.push(join('/mnt/c/Users', user, 'AppData', 'Local'));
      roaming.push(join('/mnt/c/Users', user, 'AppData', 'Roaming'));
    }
  } catch {}
  for (const l of local.filter(Boolean)) {
    // The Microsoft Store app keeps its data in Claude-Data/<package>.
    try {
      for (const pkg of readdirSync(join(l, 'Claude-Data'))) dirs.push(join(l, 'Claude-Data', pkg));
    } catch {}
    dirs.push(join(l, 'Claude'));
  }
  for (const r of roaming.filter(Boolean)) dirs.push(join(r, 'Claude'));
  return dirs.map((d) => join(d, 'plan-usage-history.json')).filter((f) => existsSync(f));
}

/** The latest 5-hour and weekly usage the Claude app saw (it is shared by Claude Code). */
export function claudeDesktopLimits(): EditorLimits | null {
  let best: { t: number; u: any } | null = null;
  for (const f of claudeDesktopFiles()) {
    try {
      const d = JSON.parse(readFileSync(f, 'utf8'));
      const last = Array.isArray(d.samples) ? d.samples.at(-1) : null;
      if (last?.u && typeof last.t === 'number' && (!best || last.t > best.t)) best = last;
    } catch {}
  }
  if (!best) return null;
  const meters: Meter[] = [];
  if (typeof best.u.fh === 'number') meters.push({ label: '5-hour window', percent: best.u.fh });
  if (typeof best.u.sd === 'number') meters.push({ label: 'Week', percent: best.u.sd });
  return meters.length ? { meters, updatedAt: best.t, source: 'app' } : null;
}

// ---------- Kiro (credits) ----------

/** Where Kiro keeps its settings database, on each system (and Windows seen from WSL). */
function editorStateFiles(app: string): string[] {
  // Tests (and unusual setups) point at one folder that holds <app>/User/globalStorage/state.vscdb.
  const only = process.env.DEVCREW_EDITORS_DIR;
  if (only) {
    const f = join(only, app, 'User', 'globalStorage', 'state.vscdb');
    return existsSync(f) ? [f] : [];
  }
  const home = homedir();
  const out = [
    process.env.APPDATA ? join(process.env.APPDATA, app) : '',
    join(home, '.config', app),
    join(home, 'Library', 'Application Support', app),
  ];
  try {
    for (const user of readdirSync('/mnt/c/Users')) out.push(join('/mnt/c/Users', user, 'AppData', 'Roaming', app));
  } catch {}
  return out.filter(Boolean).map((d) => join(d, 'User', 'globalStorage', 'state.vscdb')).filter((f) => existsSync(f));
}

let sqlite: any;
async function openCopy(file: string): Promise<{ get: (key: string) => string | null; close: () => void } | null> {
  try {
    if (!sqlite) {
      // node:sqlite prints an "experimental" warning on Node 22; it is fine for reading.
      const emit = process.emitWarning;
      process.emitWarning = ((w: unknown, ...rest: any[]) => {
        if (!String((w as any)?.message ?? w).includes('SQLite')) (emit as any).call(process, w, ...rest);
      }) as typeof process.emitWarning;
      try {
        sqlite = await import('node:sqlite' as string);
      } finally {
        process.emitWarning = emit;
      }
    }
  } catch {
    return null;
  }
  // The editor keeps the file open; reading a copy never gets in its way.
  const dir = mkdtempSync(join(tmpdir(), 'devcrew-'));
  const copy = join(dir, 'state.vscdb');
  copyFileSync(file, copy);
  const db = new sqlite.DatabaseSync(copy, { readOnly: true });
  const stmt = db.prepare('SELECT value FROM ItemTable WHERE key = ?');
  return {
    get: (key) => {
      const row = stmt.get(key) as { value?: unknown } | undefined;
      return row?.value == null ? null : String(row.value);
    },
    close: () => {
      db.close();
      try {
        unlinkSync(copy);
        rmdirSync(dir);
      } catch {}
    },
  };
}

export async function kiroLimits(): Promise<EditorLimits> {
  const candidates = editorStateFiles('Kiro').sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!candidates.length) return { meters: [], note: 'Kiro is not installed on this machine, or has not signed in yet.' };
  const db = await openCopy(candidates[0]).catch(() => null);
  if (!db) return { meters: [], note: 'Reading Kiro credits needs Node.js 22.13 or newer.' };
  try {
    const raw = db.get('kiro.kiroAgent');
    const v = raw ? JSON.parse(raw) : {};
    const state = v['kiro.resourceNotifications.usageState'];
    const meters: Meter[] = (state?.usageBreakdowns ?? []).map((b: any) => ({
      label: b.displayNamePlural ?? 'Credits',
      percent: typeof b.percentageUsed === 'number' ? b.percentageUsed : b.usageLimit ? (100 * b.currentUsage) / b.usageLimit : 0,
      used: b.currentUsage,
      limit: b.usageLimit,
      unit: (b.displayNamePlural ?? 'credits').toLowerCase(),
      resetsAt: b.resetDate ?? null,
    }));
    return {
      meters,
      model: v.lastSelectedModelId ?? null,
      updatedAt: typeof state?.timestamp === 'number' ? state.timestamp : undefined,
      note: meters.length ? undefined : 'Kiro has not shown its credits yet. Open the usage panel in Kiro once.',
    };
  } catch {
    return { meters: [], note: 'Could not read Kiro credits.' };
  } finally {
    db.close();
  }
}

const cursorLimits: EditorLimits = {
  meters: [],
  note: 'Cursor keeps its plan usage on its servers, not on this machine, so devcrew shows the tokens it sees in the hooks. Your plan usage is at cursor.com/dashboard.',
};

/** Plan limits per editor. Kiro is read at most once a minute. */
export class Limits {
  private kiro: EditorLimits = { meters: [] };
  private kiroAt = 0;

  async refresh(force = false): Promise<boolean> {
    if (!force && Date.now() - this.kiroAt < 55_000) return false;
    this.kiroAt = Date.now();
    const next = await kiroLimits().catch(() => this.kiro);
    const desktop = (() => {
      try {
        return claudeDesktopLimits();
      } catch {
        return this.desktop;
      }
    })();
    const changed = JSON.stringify([next, desktop]) !== JSON.stringify([this.kiro, this.desktop]);
    this.kiro = next;
    this.desktop = desktop;
    return changed;
  }

  private desktop: EditorLimits | null = null;

  get(): Record<'claude' | 'cursor' | 'kiro', EditorLimits> {
    // The freshest of the two: the status line (terminal) or the Claude app's own samples.
    const line = claudeLimits.meters.length ? claudeLimits : null;
    const app = this.desktop;
    let claude: EditorLimits =
      line && (!app || (line.updatedAt ?? 0) >= (app.updatedAt ?? 0)) ? line : app ? { ...app, model: claudeLimits.model ?? null } : { ...claudeLimits };
    if (!claude.meters.length)
      claude = { ...claude, note: 'No plan usage yet. The Claude desktop app saves it as you use it; in a terminal, run `devcrew statusline` once.' };
    return { claude, cursor: cursorLimits, kiro: this.kiro };
  }
}
