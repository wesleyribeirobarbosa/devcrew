import { existsSync, readFileSync } from 'node:fs';
import { posix, resolve as nodeResolve, win32 } from 'node:path';
let wslCache;
function runsInWsl() {
    if (process.platform !== 'linux')
        return false;
    if (process.env.WSL_DISTRO_NAME)
        return true;
    wslCache ??= (() => {
        try {
            return /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
        }
        catch {
            return false;
        }
    })();
    return wslCache;
}
/** The context of this machine. `DEVCREW_WSL_MOUNT` replaces `/mnt` (tests). */
export function hostCtx(over = {}) {
    return {
        platform: process.platform,
        mountRoot: (process.env.DEVCREW_WSL_MOUNT || '/mnt').replace(/\/+$/, ''),
        distro: process.env.WSL_DISTRO_NAME || null,
        wsl: runsInWsl(),
        exists: existsSync,
        ...over,
    };
}
const DRIVE = /^([A-Za-z]):(?:[\\/]+(.*))?$/s;
const WSL_UNC = /^[\\/]{2}wsl(?:\.localhost|\$)[\\/]+([^\\/]+)(?:[\\/]+(.*))?$/is;
const OTHER_UNC = /^\\\\[^\\/]/;
const parts = (rest) => {
    const out = [];
    for (const seg of (rest ?? '').split(/[\\/]+/)) {
        if (!seg || seg === '.')
            continue;
        if (seg === '..')
            out.pop();
        else
            out.push(seg);
    }
    return out;
};
const stripLong = (p) => p.replace(/^\\\\\?\\(?!UNC\\)/i, '').replace(/^\\\\\?\\UNC\\/i, '\\\\');
/** `C:\x`, `c:/x`, `\\server\share`, `\\wsl$\Ubuntu\x`: a path from a Windows machine. */
export function isWindowsPath(p) {
    const s = stripLong(p);
    return DRIVE.test(s) || WSL_UNC.test(s) || OTHER_UNC.test(s);
}
/** On a Windows server: false for a UNC path that is not `\\wsl.localhost\\…` or `\\wsl$\\…` (probing `\\host\\share` would open a network connection). */
export function isProbeable(p, ctx = hostCtx()) {
    if (ctx.platform !== 'win32')
        return true;
    const s = stripLong(p);
    return !OTHER_UNC.test(s) || WSL_UNC.test(s);
}
/** True for any absolute path, POSIX or Windows. */
export function isAbsoluteLike(p) {
    return typeof p === 'string' && (p.startsWith('/') || isWindowsPath(p));
}
/** `/mnt/c/Users/x` -> { drive: 'c', rest: 'Users/x' } (the mount root is `ctx.mountRoot`, or `/mnt` on a Windows server). */
function mounted(p, root) {
    const prefix = root + '/';
    if (!p.startsWith(prefix))
        return null;
    const m = /^([A-Za-z])(?:\/(.*))?$/s.exec(p.slice(prefix.length));
    return m ? { drive: m[1], parts: parts(m[2]) } : null;
}
/**
 * The path a hook reported, in the form of the machine the server runs on. Paths already in that
 * form (or not recognized) come back untouched.
 */
export function toHostPath(p, ctx = hostCtx()) {
    if (typeof p !== 'string' || !p)
        return p;
    const s = stripLong(p);
    if (ctx.platform === 'win32') {
        const m = mounted(s, '/mnt');
        if (m)
            return `${m.drive.toUpperCase()}:\\${m.parts.join('\\')}`;
        if (s.startsWith('/') && !s.startsWith('//') && ctx.hookDistro)
            return `\\\\wsl.localhost\\${ctx.hookDistro}\\${parts(s).join('\\')}`;
        return p;
    }
    const d = DRIVE.exec(s);
    if (d) {
        const mount = `${ctx.mountRoot}/${d[1].toLowerCase()}`;
        return (ctx.exists(mount) ? [mount, ...parts(d[2])].join('/') : p);
    }
    const u = WSL_UNC.exec(s);
    if (u)
        return (!ctx.distro || ctx.distro.toLowerCase() === u[1].toLowerCase() ? '/' + parts(u[2]).join('/') : p);
    return p;
}
/** Already in the form the server's own filesystem understands. */
export function isHostForm(p, ctx = hostCtx()) {
    return ctx.platform === 'win32' ? isWindowsPath(p) : p.startsWith('/');
}
/** One spelling per path: host form, absolute, normalized, no trailing separator. */
export function canonicalPath(p, ctx = hostCtx()) {
    const h = toHostPath(p, ctx);
    if (ctx.platform === 'win32')
        return isWindowsPath(h) ? win32.resolve(stripLong(h)) : h.replace(/(?<=.)\/+$/, '');
    if (h.startsWith('/'))
        return posix.resolve(h);
    // An unconverted Windows path (no drive mount here): keep it recognizable, never resolve it against the cwd.
    if (isWindowsPath(h))
        return stripLong(h).replace(/(?<=[^:])[\\/]+$/, '');
    return nodeResolve(h);
}
/** The string two paths are compared by: equal keys mean the same place. */
export function pathKey(p, ctx = hostCtx()) {
    const c = canonicalPath(p, ctx);
    if (ctx.platform === 'win32')
        return isWindowsPath(c) ? c.replace(/\//g, '\\').toLowerCase() : c;
    if (isWindowsPath(c))
        return c.replace(/\\/g, '/').toLowerCase();
    // Windows drives mounted in WSL are case-insensitive.
    return mounted(c, ctx.mountRoot) ? c.toLowerCase() : c;
}
export function samePath(a, b, ctx = hostCtx()) {
    return pathKey(a, ctx) === pathKey(b, ctx);
}
const sepOf = (key) => (/^[a-z]:|^\\\\/.test(key) ? '\\' : '/');
/** `child` is `parent` or lives below it. */
export function pathInside(child, parent, ctx = hostCtx()) {
    const c = pathKey(child, ctx);
    const p = pathKey(parent, ctx);
    if (c === p)
        return true;
    const sep = sepOf(p);
    return c.startsWith(p.endsWith(sep) ? p : p + sep);
}
/** `file` relative to `project` with forward slashes, or null when it is not inside (or not absolute). */
export function relativeTo(project, file, ctx = hostCtx()) {
    if (!isAbsoluteLike(file) || !pathInside(file, project, ctx) || samePath(file, project, ctx))
        return null;
    const pc = canonicalPath(project, ctx);
    return canonicalPath(file, ctx).slice(pc.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
}
/** Other spellings of a project folder that tool output may contain (Windows form of a WSL project and the reverse). */
export function foreignPrefixes(project, ctx = hostCtx()) {
    const out = [];
    const add = (base, seps) => seps.forEach((s) => out.push(base.replace(/[\\/]/g, s).replace(/[\\/]*$/, s)));
    if (ctx.platform === 'win32') {
        const d = DRIVE.exec(project);
        if (d)
            add(`/mnt/${d[1].toLowerCase()}/${parts(d[2]).join('/')}`, ['/']);
        return out;
    }
    const m = mounted(project, ctx.mountRoot);
    if (m) {
        const rest = m.parts.join('\\');
        for (const l of new Set([m.drive.toUpperCase(), m.drive.toLowerCase()]))
            add(`${l}:\\${rest}`, ['\\', '/']);
    }
    else if (ctx.distro && project.startsWith('/')) {
        const rest = parts(project).join('\\');
        add(`\\\\wsl.localhost\\${ctx.distro}\\${rest}`, ['\\']);
        add(`\\\\wsl$\\${ctx.distro}\\${rest}`, ['\\']);
    }
    return out;
}
/** The line `devcrew serve` and `devcrew status` print inside WSL, or null elsewhere. */
export function wslHint(port, ctx = hostCtx()) {
    if (!ctx.wsl)
        return null;
    return `Running inside WSL${ctx.distro ? ` (${ctx.distro})` : ''}. Windows can open it at http://127.0.0.1:${port}`;
}
