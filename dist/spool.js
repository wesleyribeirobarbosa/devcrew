import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from './files.js';
import { hostCtx, toHostPath } from './pathmap.js';
const MAX_BYTES = 6 * 1024 * 1024;
const MAX_LINES = 5000;
const MAX_LINE_BYTES = 256 * 1024;
function askWindows(ctx) {
    try {
        // Run from the drive mount so cmd.exe does not print its "UNC paths are not supported" banner.
        const r = spawnSync('cmd.exe', ['/c', 'echo %USERPROFILE%'], { cwd: `${ctx.mountRoot}/c`, encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        return r.status === 0 ? r.stdout : null;
    }
    catch {
        return null;
    }
}
const homeCache = new Map();
/** Forgets the cached answer (tests). */
export function resetWindowsHomeCache() {
    homeCache.clear();
}
/**
 * Inside WSL: the CURRENT Windows user's profile folder (`/mnt/c/Users/<me>`), asked once per process.
 * Null anywhere else, and whenever it cannot be resolved to an existing folder under the drive mount.
 */
export function currentWindowsHome(ctx = hostCtx()) {
    if (!ctx.wsl || ctx.platform === 'win32')
        return null;
    const injected = ctx.runCmd;
    const key = ctx.mountRoot;
    if (!injected && homeCache.has(key))
        return homeCache.get(key);
    let home = null;
    try {
        const out = injected ? injected() : askWindows(ctx);
        // Banner lines may precede the answer: take the last non-empty line that is a path.
        const raw = out?.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[A-Za-z]:[\\/]/.test(l)).pop();
        if (raw && !raw.includes('%')) {
            const host = toHostPath(raw, ctx);
            if (host.startsWith(ctx.mountRoot + '/') && host !== raw && ctx.exists(host))
                home = host.replace(/\/+$/, '');
        }
    }
    catch { }
    if (!injected)
        homeCache.set(key, home);
    return home;
}
const isFile = (f) => {
    try {
        const st = lstatSync(f);
        return st.isFile() && !st.isSymbolicLink();
    }
    catch {
        return false;
    }
};
const alive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (e) {
        return e?.code === 'EPERM';
    }
};
/**
 * Inside WSL: the current Windows user's spool (`C:\Users\<me>\.devcrew\spool.jsonl`) that Windows hooks wrote
 * while no server answered, plus `*.draining` files a crashed server left. Empty anywhere else, and on any error.
 */
export function windowsSpoolFiles(ctx = hostCtx()) {
    const home = currentWindowsHome(ctx);
    if (!home)
        return [];
    const dir = join(home, '.devcrew');
    const out = [];
    try {
        for (const name of readdirSync(dir)) {
            const m = /^spool\.jsonl\.(\d+)\.draining$/.exec(name);
            if (m && Number(m[1]) !== process.pid && !alive(Number(m[1])) && isFile(join(dir, name)))
                out.push(join(dir, name));
        }
    }
    catch { }
    const f = join(dir, 'spool.jsonl');
    try {
        if (isFile(f) && statSync(f).size <= MAX_BYTES)
            out.push(f);
    }
    catch { }
    return out;
}
/**
 * Takes the lines out of those files (best effort, bounded). A file is renamed before it is read, so two
 * servers never read the same lines. Lines over 256 KB are skipped; lines past the cap stay in the spool.
 */
export function drainWindowsSpools(ctx = hostCtx()) {
    const lines = [];
    for (const f of windowsSpoolFiles(ctx)) {
        if (lines.length >= MAX_LINES)
            break;
        const stale = f.endsWith('.draining');
        const taken = stale ? f : `${f}.${process.pid}.draining`;
        if (!stale) {
            try {
                renameSync(f, taken);
            }
            catch {
                continue;
            }
        }
        let rest = [];
        try {
            const all = readFileSync(taken, 'utf8').split('\n').filter(Boolean);
            let i = 0;
            for (; i < all.length && lines.length < MAX_LINES; i++)
                if (Buffer.byteLength(all[i]) <= MAX_LINE_BYTES)
                    lines.push(all[i]);
            rest = all.slice(i);
        }
        catch { }
        if (rest.length) {
            const back = join(taken, '..', 'spool.jsonl');
            try {
                if (existsSync(back))
                    appendFileSync(back, rest.join('\n') + '\n');
                else
                    atomicWrite(back, rest.join('\n') + '\n');
            }
            catch {
                continue; // keep the taken file: nothing is lost
            }
        }
        try {
            unlinkSync(taken);
        }
        catch { }
    }
    return lines;
}
