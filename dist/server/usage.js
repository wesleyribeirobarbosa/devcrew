/**
 * Which models each editor uses and how close each one is to its plan's limit. Everything is
 * read from files the editors already keep on this machine; devcrew never logs in anywhere.
 */
import { copyFileSync, existsSync, readFileSync, openSync, readSync, closeSync, readdirSync, realpathSync, statSync, unlinkSync, mkdtempSync, rmdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, isAbsolute } from 'node:path';
import { codexHome } from '../adapters/codex.js';
import { geminiHome } from '../adapters/antigravity.js';
import { hostCtx, isProbeable } from '../pathmap.js';
import { currentWindowsHome } from '../spool.js';
export const noTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
export function addTokens(a, b) {
    a.input += b.input ?? 0;
    a.output += b.output ?? 0;
    a.cacheRead += b.cacheRead ?? 0;
    a.cacheWrite += b.cacheWrite ?? 0;
    a.turns += b.turns ?? 0;
    return a;
}
// ---------- shared: which transcripts may be read, and how ----------
const MAX_CHUNK = 8 * 1024 * 1024;
const MAX_PER_CALL = 64 * 1024 * 1024;
const MAX_STATES = 500;
/** Keeps a per-file state map small: the oldest entries go first. */
function keep(map, key, value) {
    map.delete(key);
    map.set(key, value);
    while (map.size > MAX_STATES)
        map.delete(map.keys().next().value);
    return value;
}
const real = (p) => {
    try {
        return realpathSync(p);
    }
    catch {
        return null;
    }
};
/** The folders a Codex or Antigravity transcript may live in: both editors' homes and, in WSL, the current Windows user's. */
export function transcriptRoots(ctx = hostCtx()) {
    const roots = [codexHome(), geminiHome()];
    const win = currentWindowsHome(ctx);
    if (win)
        roots.push(join(win, '.codex'), join(win, '.gemini'));
    return roots.map(real).filter((r) => !!r);
}
/** The folders a Claude Code transcript may live in: the Claude home and, in WSL, the current Windows user's `.claude`. */
export function claudeRoots(ctx = hostCtx()) {
    const roots = [process.env.DEVCREW_CLAUDE_HOME || join(homedir(), '.claude')];
    const win = currentWindowsHome(ctx);
    if (win)
        roots.push(join(win, '.claude'));
    return roots.map(real).filter((r) => !!r);
}
/** The real path of a transcript when it is a `.jsonl` file inside an allowed root, else null. */
export function allowedTranscript(path, ctx = hostCtx(), roots = transcriptRoots(ctx)) {
    if (typeof path !== 'string' || !path.endsWith('.jsonl') || !isProbeable(path, ctx))
        return null;
    const file = real(path);
    if (!file || !file.endsWith('.jsonl'))
        return null;
    for (const root of roots) {
        const rel = relative(root, file);
        if (rel && !rel.startsWith('..') && !isAbsolute(rel))
            return file;
    }
    return null;
}
/** Reads what is new in a file in chunks of at most 8 MB (never sized by the file) and hands over each complete line. */
function pump(file, f, size, each) {
    const fd = openSync(file, 'r');
    try {
        let budget = MAX_PER_CALL;
        while (f.offset < size && budget > 0) {
            const len = Math.min(size - f.offset, MAX_CHUNK);
            const buf = Buffer.alloc(len);
            const n = readSync(fd, buf, 0, len, f.offset);
            if (n <= 0)
                break;
            f.offset += n;
            budget -= n;
            const all = Buffer.concat([f.rest, buf.subarray(0, n)]);
            const cut = all.lastIndexOf(10) + 1;
            f.rest = all.length - cut > MAX_CHUNK ? Buffer.alloc(0) : all.subarray(cut);
            for (const line of all.subarray(0, cut).toString('utf8').split('\n'))
                each(line);
        }
        f.size = size;
    }
    finally {
        closeSync(fd);
    }
}
const files = new Map();
function readNew(given) {
    const path = typeof given === 'string' ? allowedTranscript(given, hostCtx(), claudeRoots()) : null;
    if (!path)
        return null;
    let st;
    try {
        st = statSync(path);
    }
    catch {
        return null;
    }
    let f = files.get(path);
    if (!f || st.size < f.size) {
        f = { size: 0, offset: 0, rest: Buffer.alloc(0), byId: new Map(), last: null };
        keep(files, path, f);
    }
    if (st.size === f.offset)
        return f;
    pump(path, f, st.size, (line) => {
        if (!line.includes('"usage"'))
            return;
        try {
            const d = JSON.parse(line);
            const m = d.message;
            if (!m?.usage || !m.model || m.model === '<synthetic>')
                return;
            const u = m.usage;
            f.last = m.model;
            f.byId.set(m.id ?? d.uuid, {
                model: m.model,
                t: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, turns: 1 },
            });
        }
        catch { }
    });
    return f;
}
function totals(states) {
    const out = {};
    for (const f of states) {
        if (!f)
            continue;
        for (const { model, t } of f.byId.values())
            addTokens((out[model] ??= noTokens()), t);
    }
    return out;
}
/** Tokens per model for a Claude Code session: its transcript plus its subagents' transcripts. */
export function claudeSessionUsage(transcript) {
    const states = [readNew(transcript)];
    const own = allowedTranscript(transcript, hostCtx(), claudeRoots());
    if (!own)
        return totals(states);
    const sub = join(dirname(own), basename(own, '.jsonl'), 'subagents');
    try {
        for (const name of readdirSync(sub))
            if (name.endsWith('.jsonl'))
                states.push(readNew(join(sub, name)));
    }
    catch { }
    return totals(states);
}
/** The model of the main transcript's last assistant message (the one in use now, after any `/model`). */
export function lastModel(transcript) {
    return readNew(transcript)?.last ?? null;
}
/** The model a single transcript (a subagent's) used most. */
export function mainModel(transcript) {
    const t = totals([readNew(transcript)]);
    const best = Object.entries(t).sort((a, b) => b[1].turns - a[1].turns)[0];
    return best?.[0] ?? null;
}
const codexFiles = new Map();
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
function codexRaw(u) {
    return { input: num(u?.input_tokens), cached: num(u?.cached_input_tokens), cacheWrite: num(u?.cache_write_input_tokens), output: num(u?.output_tokens), total: num(u?.total_tokens) };
}
/** Codex counts cached and cache-written tokens inside input_tokens; devcrew's input is what is left. */
function codexTokens(d) {
    return { input: Math.max(0, d.input - d.cached - d.cacheWrite), output: d.output, cacheRead: d.cached, cacheWrite: d.cacheWrite, turns: 1 };
}
let codexRate = null;
let codexRateChanged = false;
/** One rate-limit window as a meter: 300 minutes is the 5-hour window, 10080 the week, 43200 30 days. */
function codexMeter(w) {
    if (!w || typeof w.used_percent !== 'number')
        return null;
    const min = num(w.window_minutes);
    const label = min === 300 ? '5-hour window' : min === 10080 ? 'Week' : min === 43200 ? '30 days' : min && min % 1440 === 0 ? `${min / 1440} days` : min && min % 60 === 0 ? `${min / 60}-hour window` : min ? `${min}-minute window` : 'Plan';
    return { label, percent: w.used_percent, resetsAt: typeof w.resets_at === 'number' ? new Date(w.resets_at * 1000).toISOString() : null };
}
function noteCodexRate(r, at) {
    const meters = [codexMeter(r?.primary), codexMeter(r?.secondary)].filter((m) => !!m);
    if (!meters.length || (codexRate && at < codexRate.at))
        return;
    if (!codexRate || JSON.stringify(codexRate.meters) !== JSON.stringify(meters))
        codexRateChanged = true;
    codexRate = { at, meters };
}
/** True once after the plan limits Codex wrote to its files changed (the dashboard then sends them to the browsers). */
export function takeCodexLimitsChanged() {
    const changed = codexRateChanged;
    codexRateChanged = false;
    return changed;
}
function readCodex(given, ctx) {
    const path = allowedTranscript(given, ctx);
    if (!path)
        return null;
    let st;
    try {
        st = statSync(path);
    }
    catch {
        return null;
    }
    let f = codexFiles.get(path);
    if (!f || st.size < f.size) {
        f = { size: 0, offset: 0, rest: Buffer.alloc(0), model: null, prev: null, byModel: {} };
        keep(codexFiles, path, f);
    }
    if (st.size === f.offset)
        return f;
    pump(path, f, st.size, (line) => {
        const turn = line.includes('"turn_context"');
        if (!turn && !line.includes('"token_count"'))
            return;
        try {
            const d = JSON.parse(line);
            if (d.type === 'turn_context' && typeof d.payload?.model === 'string' && d.payload.model)
                f.model = d.payload.model;
            else if (d.type === 'event_msg' && d.payload?.type === 'token_count') {
                const at = Date.parse(d.timestamp);
                if (d.payload.rate_limits)
                    noteCodexRate(d.payload.rate_limits, Number.isFinite(at) ? at : Date.now());
                const total = d.payload.info?.total_token_usage;
                if (!total)
                    return;
                const cur = codexRaw(total);
                const p = f.prev;
                // The counters only grow; a smaller one means a restart of the count, so it all counts again.
                const same = p && cur.total === p.total;
                if (same)
                    return;
                const delta = p && cur.total >= p.total ? { input: cur.input - p.input, cached: cur.cached - p.cached, cacheWrite: cur.cacheWrite - p.cacheWrite, output: cur.output - p.output, total: cur.total - p.total } : cur;
                f.prev = cur;
                addTokens((f.byModel[f.model ?? 'unknown'] ??= noTokens()), codexTokens(delta));
            }
        }
        catch { }
    });
    return f;
}
/** Tokens per model for a Codex session: its rollout file plus its subagents' rollout files (paths in this machine's form). */
export function codexSessionUsage(paths, ctx) {
    const out = {};
    for (const path of paths) {
        const f = readCodex(path, ctx);
        if (f)
            for (const [model, t] of Object.entries(f.byModel))
                addTokens((out[model] ??= noTokens()), t);
    }
    return out;
}
/** The model of a rollout file's last turn. */
export function codexLastModel(path, ctx) {
    return readCodex(path, ctx)?.model ?? null;
}
const agyFiles = new Map();
/** The transcript file to read: the one named, else its sibling (`transcript_full.jsonl` / `transcript.jsonl`). */
function agyResolve(path, ctx = hostCtx()) {
    if (typeof path !== 'string')
        return null;
    const full = 'transcript_full.jsonl';
    const plain = 'transcript.jsonl';
    const dir = dirname(path);
    const name = basename(path);
    const candidates = [path, ...(name === full ? [join(dir, plain)] : name === plain ? [join(dir, full)] : [])];
    return candidates.find((p) => isProbeable(p, ctx) && existsSync(p)) ?? null;
}
function readAgy(path, ctx) {
    const resolved = agyResolve(path, ctx);
    const file = resolved && allowedTranscript(resolved, ctx);
    if (!file)
        return null;
    let st;
    try {
        st = statSync(file);
    }
    catch {
        return null;
    }
    let f = agyFiles.get(file);
    if (!f || st.size < f.size) {
        f = { size: 0, offset: 0, rest: Buffer.alloc(0), steps: new Map(), model: null };
        keep(agyFiles, file, f);
    }
    if (st.size === f.offset)
        return f;
    pump(file, f, st.size, (line) => {
        if (!line.includes('PLANNER_RESPONSE'))
            return;
        try {
            const d = JSON.parse(line);
            if (d?.type !== 'PLANNER_RESPONSE' || typeof d.model !== 'string' || !d.model)
                return;
            f.model = d.model;
            const key = typeof d.step_index === 'number' ? d.step_index : `line${f.steps.size}`;
            f.steps.set(key, { model: d.model, t: { input: num(d.input_tokens), output: num(d.output_tokens), cacheRead: num(d.cache_read_tokens), cacheWrite: 0, turns: 1 } });
        }
        catch { }
    });
    return f;
}
/** Tokens per model for an Antigravity session: the root's transcript plus its subagents' (paths in this machine's form). */
export function agySessionUsage(paths, ctx) {
    const out = {};
    // One transcript per conversation folder, even when both file names are known.
    const byDir = new Map();
    for (const p of paths)
        if (!byDir.has(dirname(p)))
            byDir.set(dirname(p), p);
    for (const path of byDir.values()) {
        const f = readAgy(path, ctx);
        if (f)
            for (const { model, t } of f.steps.values())
                addTokens((out[model] ??= noTokens()), t);
    }
    return out;
}
/** The model of a transcript's last planner step. */
export function agyLastModel(path, ctx) {
    return readAgy(path, ctx)?.model ?? null;
}
// ---------- Claude Code plan limits (from the status line) ----------
let claudeLimits = { meters: [] };
/** The JSON Claude Code hands to its status line command. */
export function claudeStatusLine(d) {
    const meters = [];
    const rl = d?.rate_limits ?? {};
    const label = { five_hour: '5-hour window', seven_day: 'Week' };
    for (const k of ['five_hour', 'seven_day']) {
        const r = rl[k];
        if (r && typeof r.used_percentage === 'number') {
            const reset = typeof r.resets_at === 'number' ? new Date(r.resets_at * 1000).toISOString() : (r.resets_at ?? null);
            meters.push({ label: label[k], percent: r.used_percentage, resetsAt: reset });
        }
    }
    const model = d?.model?.display_name ?? d?.model?.id ?? null;
    const next = meters.length
        ? { meters, model, updatedAt: Date.now(), source: 'statusline' }
        : { meters: [], model, updatedAt: Date.now(), note: 'Claude Code sends plan limits to the status line only for Pro and Max sign-ins.' };
    const changed = JSON.stringify({ ...next, updatedAt: 0 }) !== JSON.stringify({ ...claudeLimits, updatedAt: 0 });
    claudeLimits = next;
    return changed;
}
// ---------- Claude desktop app (plan usage samples) ----------
/** Where the Claude desktop app keeps plan-usage-history.json, on each system (and Windows seen from WSL). */
function claudeDesktopFiles() {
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
    }
    catch { }
    for (const l of local.filter(Boolean)) {
        // The Microsoft Store app keeps its data in Claude-Data/<package>.
        try {
            for (const pkg of readdirSync(join(l, 'Claude-Data')))
                dirs.push(join(l, 'Claude-Data', pkg));
        }
        catch { }
        dirs.push(join(l, 'Claude'));
    }
    for (const r of roaming.filter(Boolean))
        dirs.push(join(r, 'Claude'));
    return dirs.map((d) => join(d, 'plan-usage-history.json')).filter((f) => existsSync(f));
}
/** The latest 5-hour and weekly usage the Claude app saw (it is shared by Claude Code). */
export function claudeDesktopLimits() {
    let best = null;
    for (const f of claudeDesktopFiles()) {
        try {
            const d = JSON.parse(readFileSync(f, 'utf8'));
            const last = Array.isArray(d.samples) ? d.samples.at(-1) : null;
            if (last?.u && typeof last.t === 'number' && (!best || last.t > best.t))
                best = last;
        }
        catch { }
    }
    if (!best)
        return null;
    const meters = [];
    if (typeof best.u.fh === 'number')
        meters.push({ label: '5-hour window', percent: best.u.fh });
    if (typeof best.u.sd === 'number')
        meters.push({ label: 'Week', percent: best.u.sd });
    return meters.length ? { meters, updatedAt: best.t, source: 'app' } : null;
}
// ---------- Kiro (credits) ----------
/** Where Kiro keeps its settings database, on each system (and Windows seen from WSL). */
function editorStateFiles(app) {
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
        for (const user of readdirSync('/mnt/c/Users'))
            out.push(join('/mnt/c/Users', user, 'AppData', 'Roaming', app));
    }
    catch { }
    return out.filter(Boolean).map((d) => join(d, 'User', 'globalStorage', 'state.vscdb')).filter((f) => existsSync(f));
}
let sqlite;
async function openCopy(file) {
    try {
        if (!sqlite) {
            // node:sqlite prints an "experimental" warning on Node 22; it is fine for reading.
            const emit = process.emitWarning;
            process.emitWarning = ((w, ...rest) => {
                if (!String(w?.message ?? w).includes('SQLite'))
                    emit.call(process, w, ...rest);
            });
            try {
                sqlite = await import('node:sqlite');
            }
            finally {
                process.emitWarning = emit;
            }
        }
    }
    catch {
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
            const row = stmt.get(key);
            return row?.value == null ? null : String(row.value);
        },
        close: () => {
            db.close();
            try {
                unlinkSync(copy);
                rmdirSync(dir);
            }
            catch { }
        },
    };
}
export async function kiroLimits() {
    const candidates = editorStateFiles('Kiro').sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    if (!candidates.length)
        return { meters: [], note: 'Kiro is not installed on this machine, or has not signed in yet.' };
    const db = await openCopy(candidates[0]).catch(() => null);
    if (!db)
        return { meters: [], note: 'Reading Kiro credits needs Node.js 22.13 or newer.' };
    try {
        const raw = db.get('kiro.kiroAgent');
        const v = raw ? JSON.parse(raw) : {};
        const state = v['kiro.resourceNotifications.usageState'];
        const meters = (state?.usageBreakdowns ?? []).map((b) => ({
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
    }
    catch {
        return { meters: [], note: 'Could not read Kiro credits.' };
    }
    finally {
        db.close();
    }
}
const cursorLimits = {
    meters: [],
    note: 'Grok Build keeps its plan usage on its servers, not on this machine, so devcrew shows the tokens it sees in the hooks. Your plan usage is at cursor.com/dashboard.',
};
const antigravityLimits = {
    meters: [],
    note: 'Antigravity does not share plan limits. devcrew shows the models and tokens it reads from the conversation transcripts.',
};
/** Plan limits per editor. Kiro is read at most once a minute. */
export class Limits {
    kiro = { meters: [] };
    kiroAt = 0;
    async refresh(force = false) {
        if (!force && Date.now() - this.kiroAt < 55_000)
            return false;
        this.kiroAt = Date.now();
        const next = await kiroLimits().catch(() => this.kiro);
        const desktop = (() => {
            try {
                return claudeDesktopLimits();
            }
            catch {
                return this.desktop;
            }
        })();
        const changed = JSON.stringify([next, desktop]) !== JSON.stringify([this.kiro, this.desktop]);
        this.kiro = next;
        this.desktop = desktop;
        return changed;
    }
    desktop = null;
    get() {
        // The freshest of the two: the status line (terminal) or the Claude app's own samples.
        const line = claudeLimits.meters.length ? claudeLimits : null;
        const app = this.desktop;
        let claude = line && (!app || (line.updatedAt ?? 0) >= (app.updatedAt ?? 0)) ? line : app ? { ...app, model: claudeLimits.model ?? null } : { ...claudeLimits };
        if (!claude.meters.length)
            claude = { ...claude, note: 'No plan usage yet. The Claude desktop app saves it as you use it; in a terminal, run `devcrew statusline` once.' };
        const codex = codexRate
            ? { meters: codexRate.meters, updatedAt: codexRate.at, source: 'rollout', note: 'Plan limits from Codex session files, updated as Codex works.' }
            : { meters: [], note: 'No plan usage yet. devcrew reads it from Codex session files once a Codex session has run.' };
        return { claude, cursor: cursorLimits, kiro: this.kiro, codex, antigravity: antigravityLimits };
    }
}
