/**
 * Keeps the dashboard server running without anyone starting it: the MCP server (which every
 * editor launches), `devcrew init`/`sync` and the hooks bring it up in the background when it
 * is not there, and replace it when an older devcrew is still running after an update.
 */
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_PATH, VERSION, defaultPort, homeDir } from './paths.js';
export const serverLog = () => join(homeDir(), 'serve.log');
const launcherFile = () => join(homeDir(), 'launcher.json');
const startLock = () => join(homeDir(), 'start.lock');
/** True when nothing should start a server on its own (tests, or people who opt out). */
export function autostartOff() {
    return !!process.env.DEVCREW_NO_AUTOSTART || !!process.env.VITEST;
}
/** -1, 0 or 1, comparing "0.6.0"-style versions. */
export function compareVersions(a, b) {
    const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
    const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d)
            return d > 0 ? 1 : -1;
    }
    return 0;
}
/** Tells the hooks how to start this devcrew (they run in editors, where `devcrew` may not be on the PATH). */
export function writeLauncher() {
    try {
        mkdirSync(homeDir(), { recursive: true });
        writeFileSync(launcherFile(), JSON.stringify({ node: process.execPath, cli: CLI_PATH, version: VERSION }, null, 2) + '\n');
    }
    catch { }
}
export async function serverInfo(port = defaultPort()) {
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
        // devcrew before 0.7 has no /api/health, but says who it is on every answer… or not at all.
        if (res.status === 404)
            return (await res.text()).includes('Not found') ? { version: res.headers.get('x-devcrew-version') ?? '0.0.0', pid: 0, port } : null;
        if (!res.ok)
            return null;
        const d = (await res.json());
        return { version: String(d.version ?? '0.0.0'), pid: Number(d.pid ?? 0), port };
    }
    catch {
        return null;
    }
}
/**
 * The `devcrew serve` processes on this port, from the process list (Linux, macOS, WSL). Only
 * for devcrew before 0.7, which cannot be asked to stop.
 */
function legacyServers(port) {
    if (process.platform === 'win32')
        return [];
    try {
        const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 3000 });
        return out
            .split('\n')
            .map((l) => l.trim().match(/^(\d+)\s+(.*)$/))
            // Exactly `node <…devcrew…> serve`: never a shell or anything else that merely mentions it.
            .filter((m) => {
            if (!m)
                return false;
            const [bin, script, cmd] = m[2].split(/\s+/);
            return /(^|\/)(node|nodejs)$/.test(bin ?? '') && /devcrew/.test(script ?? '') && (cmd === 'serve' || cmd === 'start');
        })
            .filter((m) => {
            const p = m[2].match(/--port[ =](\d+)/);
            return p ? Number(p[1]) === port : port === 4747;
        })
            .map((m) => Number(m[1]))
            .filter((pid) => pid !== process.pid);
    }
    catch {
        return [];
    }
}
/** Asks a running server to stop and waits until it is gone. */
export async function stopServer(port = defaultPort()) {
    let res = null;
    try {
        res = await fetch(`http://127.0.0.1:${port}/api/shutdown`, { method: 'POST', headers: { 'x-devcrew': 'shutdown' }, signal: AbortSignal.timeout(1500) });
    }
    catch { }
    if (res?.status === 404)
        for (const pid of legacyServers(port))
            try {
                process.kill(pid, 'SIGTERM');
            }
            catch { }
    for (let i = 0; i < 40; i++) {
        if (!(await serverInfo(port)))
            return true;
        await new Promise((r) => setTimeout(r, 100));
    }
    return false;
}
/** One starter at a time across processes (several hooks can fire at once). */
function takeLock() {
    try {
        mkdirSync(homeDir(), { recursive: true });
        mkdirSync(startLock());
        return true;
    }
    catch {
        try {
            if (Date.now() - statSync(startLock()).mtimeMs > 20_000) {
                rmSync(startLock(), { recursive: true, force: true });
                mkdirSync(startLock());
                return true;
            }
        }
        catch { }
        return false;
    }
}
const dropLock = () => rmSync(startLock(), { recursive: true, force: true });
/** Starts `devcrew serve` detached from this process, logging to ~/.devcrew/serve.log. */
export function spawnServer(port = defaultPort()) {
    mkdirSync(homeDir(), { recursive: true });
    try {
        if (statSync(serverLog()).size > 2_000_000)
            truncateSync(serverLog(), 0);
    }
    catch { }
    const out = openSync(serverLog(), 'a');
    const child = spawn(process.execPath, [CLI_PATH, 'serve', '--port', String(port)], {
        detached: true,
        stdio: ['ignore', out, out],
        env: { ...process.env, DEVCREW_BACKGROUND: '1' },
        windowsHide: true,
    });
    child.unref();
    closeSync(out);
}
/**
 * Makes sure this devcrew's dashboard is running: starts it when nothing answers, and replaces
 * an older version left running after an update. A newer one is left alone.
 */
export async function ensureServer(port = defaultPort()) {
    writeLauncher();
    if (autostartOff())
        return 'off';
    const info = await serverInfo(port);
    if (info && compareVersions(info.version, VERSION) >= 0)
        return 'running';
    if (!takeLock())
        return info ? 'running' : 'failed';
    try {
        if (info && !(await stopServer(port)))
            return 'failed';
        spawnServer(port);
        for (let i = 0; i < 50; i++) {
            await new Promise((r) => setTimeout(r, 100));
            if (await serverInfo(port))
                return info ? 'replaced' : 'started';
        }
        return 'failed';
    }
    finally {
        dropLock();
    }
}
