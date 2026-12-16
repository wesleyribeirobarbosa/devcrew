/**
 * `devcrew uninstall`: takes devcrew out of projects and the user folder. Only what devcrew
 * created goes: generated files (with the marker), its entries in shared JSON files, its block
 * in CLAUDE.md, the folders it left empty, and the project's own `.devcrew/` folder.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, parse, resolve } from 'node:path';
import { geminiHooksFile, geminiSymlinked, geminiTargets, removeAgyHooks, removeGeminiMcp } from './adapters/antigravity.js';
import { removeClaudeHooks, removeClaudePermissions } from './adapters/claude.js';
import { codexHome, codexHooksEmpty, removeCodexHooks } from './adapters/codex.js';
import { cursorHome, removeCursorHooks } from './adapters/cursor.js';
import { Changes, MARKER, isDevcrewMcpEntry, mergeJson, removeBlock, removeOwned, removeTomlBlock } from './files.js';
import { PACKAGE_NAME, PACKAGE_ROOT, globalPackageDir, homeDir, projectDir } from './paths.js';
import { listProjects, unregisterProject } from './registry.js';
import { statuslineOff, watchOff } from './watch.js';
const INVALID = 'is not valid JSON, left as it is: remove the devcrew entries by hand';
const isEmpty = (d) => !!d && typeof d === 'object' && !Array.isArray(d) && !Object.keys(d).length;
/** A Cursor hooks file with nothing left but `{ version: 1, hooks: {} }`. */
const cursorEmpty = (d) => {
    const keys = Object.keys(d ?? {});
    return keys.every((k) => k === 'version' || k === 'hooks') && d.version === 1 && isEmpty(d.hooks ?? {});
};
function removeMcpServer(d) {
    if (!d?.mcpServers || typeof d.mcpServers !== 'object')
        return;
    if (!isDevcrewMcpEntry(d.mcpServers.devcrew))
        return;
    delete d.mcpServers.devcrew;
    if (isEmpty(d.mcpServers))
        delete d.mcpServers;
}
/** Takes devcrew out of a JSON file another tool shares. Deleted when only devcrew's part was there. */
function unmergeJson(changes, file, fn, empty = isEmpty) {
    if (!existsSync(file) || !statSync(file).isFile())
        return;
    mergeJson(changes, file, fn, { empty, invalid: INVALID });
}
/** Antigravity's subagents are markdown files, checked for the marker like the others. */
const AGY_AGENTS = join('.agents', 'agents');
const AGENT_DIRS = [join('.claude', 'agents'), join('.cursor', 'agents'), join('.kiro', 'agents'), AGY_AGENTS];
const CODEX_AGENTS = join('.codex', 'agents');
/** Folders devcrew may have created, deepest first. Each goes only when it is empty. */
const OWN_FOLDERS = [
    join('.claude', 'agents'),
    '.claude',
    join('.cursor', 'agents'),
    join('.cursor', 'rules'),
    '.cursor',
    join('.kiro', 'agents'),
    join('.kiro', 'hooks'),
    join('.kiro', 'steering'),
    join('.kiro', 'settings'),
    '.kiro',
    join('.codex', 'agents'),
    '.codex',
    join('.agents', 'agents'),
    join('.agents', 'rules'),
    '.agents',
];
/** Removes devcrew from one project and keeps everything of yours. */
export function removeProject(dir) {
    const project = resolve(dir);
    const changes = new Changes(project);
    if (!existsSync(project))
        throw new Error(`${project} does not exist.`);
    // Agents: every file devcrew generated, even for roles that were renamed or deleted since.
    for (const rel of AGENT_DIRS) {
        const folder = join(project, rel);
        if (!existsSync(folder) || !statSync(folder).isDirectory())
            continue;
        for (const e of readdirSync(folder, { withFileTypes: true })) {
            if (!e.isFile() || !e.name.endsWith('.md'))
                continue;
            const file = join(folder, e.name);
            try {
                if (readFileSync(file, 'utf8').includes(MARKER))
                    removeOwned(changes, file);
            }
            catch { }
        }
    }
    // Codex agents are TOML files.
    const codexAgents = join(project, CODEX_AGENTS);
    if (existsSync(codexAgents) && statSync(codexAgents).isDirectory()) {
        for (const e of readdirSync(codexAgents, { withFileTypes: true })) {
            if (!e.isFile() || !e.name.endsWith('.toml'))
                continue;
            const file = join(codexAgents, e.name);
            try {
                if (readFileSync(file, 'utf8').includes(MARKER))
                    removeOwned(changes, file);
            }
            catch { }
        }
    }
    removeOwned(changes, join(project, '.cursor', 'rules', 'devcrew.mdc'));
    removeOwned(changes, join(project, '.kiro', 'hooks', 'devcrew.json'));
    removeOwned(changes, join(project, '.kiro', 'steering', 'devcrew.md'));
    unmergeJson(changes, join(project, '.claude', 'settings.json'), (d) => {
        removeClaudeHooks(d);
        removeClaudePermissions(d);
    });
    unmergeJson(changes, join(project, '.cursor', 'hooks.json'), removeCursorHooks, cursorEmpty);
    unmergeJson(changes, join(project, '.codex', 'hooks.json'), removeCodexHooks, codexHooksEmpty);
    removeTomlBlock(changes, join(project, '.codex', 'config.toml'));
    unmergeJson(changes, join(project, '.agents', 'hooks.json'), removeAgyHooks);
    removeOwned(changes, join(project, '.agents', 'rules', 'devcrew.md'));
    for (const rel of ['.mcp.json', join('.cursor', 'mcp.json'), join('.kiro', 'settings', 'mcp.json')])
        unmergeJson(changes, join(project, rel), removeMcpServer);
    removeBlock(changes, join(project, 'CLAUDE.md'));
    removeBlock(changes, join(project, 'AGENTS.md'));
    for (const rel of OWN_FOLDERS) {
        const folder = join(project, rel);
        try {
            if (statSync(folder).isDirectory() && !readdirSync(folder).length) {
                rmdirSync(folder);
                changes.add(folder, 'removed');
            }
        }
        catch { }
    }
    const own = projectDir(project);
    if (existsSync(own)) {
        rmSync(own, { recursive: true, force: true });
        changes.add(own, 'removed');
    }
    unregisterProject(project);
    return changes;
}
/** The projects to clean: every devcrew project the dashboard knows, the folders given, and this one. */
export function uninstallTargets(dirs = [], cwd = process.cwd()) {
    const found = new Set();
    for (const p of listProjects())
        if (!p.watched || existsSync(projectDir(p.path)))
            found.add(resolve(p.path));
    for (const d of dirs)
        found.add(resolve(d));
    // The current folder counts only when no folder is named, so `uninstall <dir>` never touches where you stand.
    if (!dirs.length && existsSync(projectDir(resolve(cwd))))
        found.add(resolve(cwd));
    return [...found];
}
/** Never deletes a home or a root folder, whatever DEVCREW_HOME says. */
function safeToDelete(dir) {
    const abs = resolve(dir);
    return abs !== parse(abs).root && abs !== resolve(homedir());
}
/**
 * The user level: devcrew's Claude Code hooks and status line, its Cursor user hook, and
 * ~/.devcrew (event log, registry, dashboard log).
 */
export function removeUserLevel() {
    const changes = new Changes(homedir());
    // The status line first: its previous value is kept in ~/.devcrew.
    changes.list.push(...dedupeChanges([...statuslineOff().list, ...watchOff().list]));
    unmergeJson(changes, join(cursorHome(), 'hooks.json'), removeCursorHooks, cursorEmpty);
    unmergeJson(changes, join(codexHome(), 'hooks.json'), removeCodexHooks, codexHooksEmpty);
    // Antigravity: the user-level hook and the global MCP entry, in every profile devcrew wrote to (Windows ones from WSL too).
    const targets = geminiTargets({ command: 'devcrew', args: ['mcp'] });
    for (const t of targets) {
        const hooks = geminiHooksFile(t.home);
        if (existsSync(hooks) && geminiSymlinked(hooks))
            changes.add(hooks, 'skipped', 'is (or sits in) a symlink, left alone');
        else
            unmergeJson(changes, hooks, removeAgyHooks);
    }
    removeGeminiMcp(changes, targets);
    const home = homeDir();
    if (existsSync(home)) {
        if (!safeToDelete(home))
            changes.add(home, 'skipped', 'DEVCREW_HOME points at a home or root folder, left alone');
        else {
            // On Windows the dashboard that just stopped may still hold serve.log for a moment (EBUSY).
            rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
            changes.add(home, 'removed');
        }
    }
    return changes;
}
const WEIGHT = { unchanged: 0, created: 1, updated: 2, removed: 3, skipped: 4 };
/** One line per file: two steps on the same file (status line and hooks in Claude's settings) show once. */
export function dedupeChanges(list) {
    const byFile = new Map();
    for (const c of list) {
        const seen = byFile.get(c.file);
        if (!seen) {
            byFile.set(c.file, { ...c });
            continue;
        }
        if (WEIGHT[c.result] > WEIGHT[seen.result])
            seen.result = c.result;
        if (c.note && c.note !== seen.note)
            seen.note = seen.note ? `${seen.note}; ${c.note}` : c.note;
    }
    return [...byFile.values()];
}
/** What could not be removed: files left as they were (`!`). */
export const problems = (changes) => changes.list.filter((c) => c.result === 'skipped').length;
/** The last line of `devcrew uninstall`. */
export function uninstallSummary(failed) {
    return failed
        ? `devcrew is removed, except for ${failed} thing(s) marked with ! above: remove those by hand.`
        : 'devcrew is removed.';
}
/** Waits until the process is gone (the dashboard closes its log only when it exits). */
export async function waitForExit(pid, ms = 3000) {
    if (!pid || pid === process.pid)
        return;
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try {
            process.kill(pid, 0);
        }
        catch {
            return;
        }
        await new Promise((r) => setTimeout(r, 100));
    }
}
// npm is npm.cmd on Windows, which only runs through a shell.
const npm = 'npm';
/** npm's global node_modules folder, or null when npm is missing. */
export function npmGlobalRoot() {
    const r = spawnSync(npm, ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32', timeout: 15_000 });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}
const real = (p) => {
    try {
        return realpathSync(p);
    }
    catch {
        return resolve(p);
    }
};
/** True when this devcrew is the one installed with `npm install -g` (or `npm link`). */
export function isGlobalInstall(root, pkg = PACKAGE_ROOT) {
    if (!root)
        return false;
    const installed = globalPackageDir(root);
    return existsSync(installed) && real(installed) === real(pkg);
}
/** Runs `npm uninstall -g <package>`, showing npm's output. */
export function npmUninstall(packageName = PACKAGE_NAME) {
    const r = spawnSync(npm, ['uninstall', '-g', packageName], { stdio: 'inherit', shell: process.platform === 'win32' });
    return r.status === 0;
}
