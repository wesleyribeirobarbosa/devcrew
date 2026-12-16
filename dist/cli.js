#!/usr/bin/env node
import { takeRoleWarnings } from './roles.js';
import { exec } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AGY_NOTE, geminiHome } from './adapters/antigravity.js';
import { CODEX_SUBFOLDER_NOTE, codexHome } from './adapters/codex.js';
import { TOOLS, init, sync } from './init.js';
import { formatSizes } from './measure.js';
import { runMcp } from './mcp.js';
import { compareVersions, ensureServer, serverInfo, serverLog, stopServer, writeLauncher } from './daemon.js';
import { PACKAGE_NAME, PACKAGE_ROOT, VERSION, defaultPort, homeDir } from './paths.js';
import { wslHint } from './pathmap.js';
import { findProject, listProjects } from './registry.js';
import { syncAll, update } from './update.js';
const HELP = `devcrew ${VERSION}: a fixed dev team of agents (PO, Tech Lead, Dev, QA) for Claude Code, Grok Build (formerly Cursor), Kiro, Codex and Antigravity, with a local dashboard.

Usage
  devcrew init [dir]     Add the team to a project and set up every editor
  devcrew sync [dir]     Rewrite the editor files (after editing a role, or updating devcrew)
  devcrew sync --all     Sync every project the dashboard knows
  devcrew update [--check]  Install the latest release, sync every project and restart the dashboard.
                         --check only compares the versions
  devcrew serve          Run the dashboard here (http://127.0.0.1:4747). Not needed day to day:
                         the editors start it in the background on their own
  devcrew serve --background  Start it in the background and return
  devcrew status         Is the dashboard running, which version, where
  devcrew stop           Stop the dashboard (the editors start it again when they need it)
  devcrew watch [--off]  Also show Claude Code, Grok Build, Codex and Antigravity activity in every other project
  devcrew statusline [--off]  Show Claude Code's plan limits (5-hour window, week) on the dashboard
  devcrew projects       List the projects the dashboard knows
  devcrew mcp            Run the board MCP server (editors start this themselves)
  devcrew uninstall [dir...]  Remove devcrew from every project, your user folder and npm.
                         Asks first. --yes skips the question, --keep-package keeps the npm package

Options
  --tools claude,cursor,kiro,codex,antigravity   Only these editors (default: all five)
  --force                      Overwrite agent files that devcrew did not create
  --port <n>                   Dashboard port (default 4747, or DEVCREW_PORT)
  --open                       Open the dashboard in the browser
`;
function parseArgs(argv) {
    const flags = {};
    const rest = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith('--')) {
            const [k, v] = a.slice(2).split('=');
            if (v !== undefined)
                flags[k] = v;
            else if (['tools', 'port', 'team'].includes(k) && argv[i + 1] && !argv[i + 1].startsWith('--'))
                flags[k] = argv[++i];
            else
                flags[k] = true;
        }
        else if (a === '-h')
            flags.help = true;
        else if (a === '-y')
            flags.yes = true;
        else
            rest.push(a);
    }
    return { flags, rest };
}
function tools(flag) {
    if (typeof flag !== 'string')
        return undefined;
    const list = flag.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const bad = list.filter((t) => !TOOLS.includes(t));
    if (bad.length)
        throw new Error(`Unknown editor: ${bad.join(', ')}. Use ${TOOLS.join(', ')}.`);
    return list;
}
const SYMBOL = { created: '+', updated: '~', unchanged: '=', skipped: '!', removed: '-' };
function report(changes, text = { none: 'Everything is up to date.', skipped: 'Run again with --force to overwrite them.' }) {
    for (const c of changes.list) {
        if (c.result === 'unchanged' && !c.note)
            continue;
        console.log(`  ${SYMBOL[c.result]} ${c.file}${c.note ? `  (${c.note})` : ''}`);
    }
    if (changes.list.every((c) => c.result === 'unchanged' && !c.note))
        console.log(`  ${text.none}`);
    const skipped = changes.list.filter((c) => c.result === 'skipped').length;
    if (skipped)
        console.log(`\n  ${skipped} file(s) skipped. ${text.skipped}`);
    for (const i of changes.info)
        console.log(`  ${i}`);
    for (const w of takeRoleWarnings())
        console.log(`  ! ${w}`);
    if (changes.sizes)
        for (const line of formatSizes(changes.sizes))
            console.log(`  ${line}`);
}
const EDITOR_NAMES = { claude: 'Claude Code', cursor: 'Grok Build', kiro: 'Kiro', codex: 'Codex', antigravity: 'Antigravity' };
/** "Claude Code, Grok Build and Kiro": the editors in a list, in plain words. */
function editorList(chosen) {
    const names = (chosen?.length ? chosen : Object.keys(EDITOR_NAMES)).map((t) => EDITOR_NAMES[t] ?? t);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
}
async function ask(question) {
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return /^(y|yes)$/i.test((await rl.question(question)).trim());
    }
    finally {
        rl.close();
    }
}
const UNINSTALL_TEXT = { none: 'Nothing of devcrew here.', skipped: 'Remove the devcrew entries from them by hand.' };
/** `devcrew uninstall`: shows the plan, asks, then removes. The work itself is in uninstall.ts. */
async function uninstall(dirs, flags) {
    // Nothing may start the dashboard again while devcrew is being removed.
    process.env.DEVCREW_NO_AUTOSTART = '1';
    const { isGlobalInstall, npmGlobalRoot, npmUninstall, problems, removeProject, removeUserLevel, uninstallSummary, uninstallTargets, waitForExit } = await import('./uninstall.js');
    const { claudeHome } = await import('./watch.js');
    const { cursorHome } = await import('./adapters/cursor.js');
    const projects = uninstallTargets(dirs);
    const keepPackage = !!flags['keep-package'];
    const global = !keepPackage && isGlobalInstall(npmGlobalRoot());
    console.log('devcrew uninstall\n\nThis removes:');
    if (projects.length) {
        console.log('\n  In each project: the files devcrew generated, its entries in your settings and MCP files,');
        console.log('  its block in CLAUDE.md and AGENTS.md, and the whole .devcrew/ folder with board.json (every card), roles and TEAM.md.');
        for (const p of projects)
            console.log(`    ${p}`);
    }
    else
        console.log('\n  No devcrew projects found. To clean a folder anyway: devcrew uninstall <dir>');
    console.log(`\n  For your user: devcrew's hooks and status line in ${join(claudeHome(), 'settings.json')},`);
    console.log(`  its hooks in ${join(cursorHome(), 'hooks.json')}, ${join(codexHome(), 'hooks.json')} and ${join(geminiHome(), 'config', 'hooks.json')},\n  its devcrew entry in Antigravity's global ${join(geminiHome(), 'config', 'mcp_config.json')} (and in your Windows profiles from WSL), and ${homeDir()} (dashboard log, events, project list).`);
    if (keepPackage)
        console.log('\n  The npm package stays (--keep-package).');
    else if (global)
        console.log(`\n  The npm package: npm uninstall -g ${PACKAGE_NAME}`);
    else
        console.log(`\n  The npm package is not touched: this devcrew is not installed with npm -g (it runs from ${PACKAGE_ROOT}).`);
    console.log('\n  Your own files (agents, rules, hooks, settings, MCP servers, CLAUDE.md text) are kept.\n');
    if (!flags.yes) {
        if (!process.stdin.isTTY) {
            console.log('Nothing was changed. Run `devcrew uninstall --yes` to remove devcrew without the question.');
            process.exitCode = 1;
            return;
        }
        if (!(await ask('Remove devcrew from everything listed above? [y/N] ')))
            return void console.log('Nothing was changed.');
    }
    const port = defaultPort();
    const running = await serverInfo(port);
    if (running) {
        const stopped = await stopServer(port);
        console.log(stopped ? '\nDashboard stopped.' : '\nCould not stop the dashboard. Stop it with `devcrew stop`, or end the `devcrew serve` process.');
        if (stopped)
            await waitForExit(running.pid);
    }
    let failed = 0;
    for (const p of projects) {
        console.log(`\n${p}`);
        try {
            const changes = removeProject(p);
            report(changes, UNINSTALL_TEXT);
            failed += problems(changes);
        }
        catch (e) {
            failed++;
            console.log(`  ! ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    console.log('\nUser level');
    try {
        const changes = removeUserLevel();
        report(changes, UNINSTALL_TEXT);
        failed += problems(changes);
    }
    catch (e) {
        failed++;
        console.log(`  ! ${e instanceof Error ? e.message : String(e)}`);
    }
    if (keepPackage)
        console.log('\nThe npm package was kept (--keep-package).');
    else if (!global)
        console.log(`\nThe npm package was not removed: this devcrew runs from ${PACKAGE_ROOT}, not from npm -g.`);
    else {
        console.log(`\nnpm uninstall -g ${PACKAGE_NAME}`);
        if (!npmUninstall()) {
            failed++;
            console.log(`  ! Could not remove the npm package. Run it yourself: npm uninstall -g ${PACKAGE_NAME}`);
        }
    }
    if (failed)
        process.exitCode = 1;
    console.log(`\n${uninstallSummary(failed)} Restart Claude Code, Grok Build, Kiro, Codex and Antigravity so they drop the hooks and the MCP server.`);
}
/** After init and sync with Antigravity selected: what to expect from it. */
function antigravityHint(chosen) {
    if (chosen && !chosen.includes('antigravity'))
        return;
    console.log(`\n  ${AGY_NOTE}`);
}
/** After init and sync with Codex selected: what Codex needs before it loads the project's hooks. */
function codexHint(chosen) {
    if (chosen && !chosen.includes('codex'))
        return;
    console.log(`
  Codex loads project hooks and config only in trusted projects: trust this project when Codex
  asks, then review the devcrew hooks in /hooks (Settings > Hooks in the desktop app).
  ${CODEX_SUBFOLDER_NOTE}`);
}
/** After init and sync: the dashboard is up (started or updated in the background). */
async function dashboardLine() {
    const port = defaultPort();
    const r = await ensureServer(port);
    const url = `http://127.0.0.1:${port}`;
    if (r === 'started')
        console.log(`\n  Dashboard started in the background: ${url}`);
    else if (r === 'replaced')
        console.log(`\n  Dashboard updated to devcrew ${VERSION}: ${url}`);
    else if (r === 'running')
        console.log(`\n  Dashboard: ${url}`);
    else if (r === 'failed')
        console.log(`\n  Could not start the dashboard. See ${serverLog()}`);
}
function open(url) {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    exec(`${cmd} "${url}"`, () => { });
}
async function main() {
    const [command = 'help', ...args] = process.argv.slice(2);
    const { flags, rest } = parseArgs(args);
    if (flags.help || command === 'help' || command === '--help' || command === '-h')
        return void console.log(HELP);
    if (command === '--version' || command === '-v' || command === 'version')
        return void console.log(VERSION);
    switch (command) {
        case 'init': {
            const dir = resolve(rest[0] ?? '.');
            console.log(`devcrew init ${dir}\n`);
            const chosen = tools(flags.tools);
            const team = typeof flags.team === 'string' ? flags.team : undefined;
            report(init(dir, { tools: chosen, force: !!flags.force, team }));
            codexHint(chosen);
            antigravityHint(chosen);
            console.log(`
  The team is ready: po, tech-lead, dev, security and qa are subagents in ${editorList(chosen)},
  and the board moves on its own as they work.
  Edit .devcrew/roles/*.md to shape them, then run \`devcrew sync\`.
  Restart your editors so they load the hooks. The dashboard runs in the background on its own.`);
            await dashboardLine();
            return;
        }
        case 'sync': {
            if (flags.all) {
                const failed = syncAll((path, r) => {
                    console.log(`devcrew sync ${path}\n`);
                    if (r instanceof Error)
                        console.log(`  ! Failed: ${r.message}`);
                    else
                        report(r);
                    console.log('');
                });
                if (failed) {
                    console.log(`${failed} project(s) failed.`);
                    process.exitCode = 1;
                }
                codexHint(undefined);
                antigravityHint(undefined);
                await dashboardLine();
                return;
            }
            const dir = findProject(resolve(rest[0] ?? '.')) ?? resolve(rest[0] ?? '.');
            console.log(`devcrew sync ${dir}\n`);
            const chosen = tools(flags.tools);
            report(sync(dir, { tools: chosen, force: !!flags.force }));
            codexHint(chosen);
            antigravityHint(chosen);
            await dashboardLine();
            return;
        }
        case 'serve':
        case 'start': {
            const port = flags.port ? Number(flags.port) : defaultPort();
            const host = typeof flags.host === 'string' ? flags.host : '127.0.0.1';
            const url = `http://127.0.0.1:${port}`;
            writeLauncher();
            if (flags.background) {
                const r = await ensureServer(port);
                if (r === 'failed' || r === 'off')
                    throw new Error(r === 'off' ? 'Starting in the background is turned off (DEVCREW_NO_AUTOSTART).' : `Could not start the dashboard. See ${serverLog()}`);
                console.log(`devcrew dashboard${r === 'running' ? ' (already running)' : ''}: ${url}`);
                if (flags.open)
                    open(url);
                return;
            }
            // One already running: an older devcrew is replaced, the same one is simply reused.
            const running = await serverInfo(port);
            if (running && compareVersions(running.version, VERSION) >= 0) {
                console.log(`devcrew dashboard is already running in the background (devcrew ${running.version}): ${url}`);
                console.log('You can close this terminal: it keeps running. Stop it with `devcrew stop`.');
                if (flags.open)
                    open(url);
                return;
            }
            if (running) {
                console.log(`Replacing devcrew ${running.version} with ${VERSION}…`);
                await stopServer(port);
            }
            const { startServer } = await import('./server/http.js');
            let stop = async () => { };
            const { url: served, close } = await startServer({ port, host, onShutdown: () => void stop() }).catch((e) => {
                if (e?.code === 'EADDRINUSE')
                    throw new Error(`Port ${port} is in use by another program. Use --port to pick another.`);
                throw e;
            });
            const info = join(homeDir(), 'server.json');
            writeFileSync(info, JSON.stringify({ pid: process.pid, port, version: VERSION, startedAt: new Date().toISOString() }, null, 2) + '\n');
            stop = async () => {
                await close();
                rmSync(info, { force: true });
                process.exit(0);
            };
            process.on('SIGINT', () => void stop());
            process.on('SIGTERM', () => void stop());
            console.log(`devcrew ${VERSION} dashboard: ${served}`);
            const wsl = wslHint(port);
            if (wsl)
                console.log(wsl);
            const known = listProjects();
            console.log(known.length ? `Projects: ${known.map((p) => p.name).join(', ')}` : 'No projects yet. Run `devcrew init` inside a project.');
            if (!process.env.DEVCREW_BACKGROUND)
                console.log('Tip: you do not need to keep this open. The editors start the dashboard in the background on their own.');
            if (flags.open)
                open(served);
            return;
        }
        case 'status': {
            const port = defaultPort();
            const s = await serverInfo(port);
            if (!s)
                return void console.log(`The dashboard is not running. It starts on its own with your editors, or run \`devcrew serve --background\`.`);
            console.log(`devcrew ${s.version === '0.0.0' ? 'before 0.7' : s.version} dashboard is running: http://127.0.0.1:${port} (pid ${s.pid})${compareVersions(s.version, VERSION) < 0 ? `\nIt is older than the installed devcrew ${VERSION}; it is replaced the next time an editor starts, or run \`devcrew serve --background\`.` : ''}`);
            const wsl = wslHint(port);
            if (wsl)
                console.log(wsl);
            return;
        }
        case 'stop': {
            const port = defaultPort();
            if (!(await serverInfo(port)))
                return void console.log('The dashboard is not running.');
            console.log((await stopServer(port)) ? 'Dashboard stopped. Your editors start it again the next time they need it.' : 'Could not stop the dashboard.');
            return;
        }
        case 'watch': {
            const { watchOff, watchOn } = await import('./watch.js');
            if (flags.off) {
                console.log('devcrew watch --off\n');
                report(watchOff());
                console.log('\n  The dashboard shows devcrew projects only again.');
            }
            else {
                console.log('devcrew watch\n');
                report(watchOn());
                console.log(`
  The dashboard now shows Claude Code, Grok Build, Codex and Antigravity activity in every project, not only
  the ones with a devcrew team. Restart the editors to load the hooks; Codex asks you to
  review the new user hook in /hooks first.
  Kiro has no user-level hooks: run \`devcrew init\` in a project to watch Kiro there.
  Turn it off with \`devcrew watch --off\`.`);
            }
            return;
        }
        case 'statusline': {
            const { statuslineOff, statuslineOn } = await import('./watch.js');
            if (flags.off) {
                console.log('devcrew statusline --off\n');
                report(statuslineOff());
                console.log('\n  Claude Code has its previous status line back.');
            }
            else {
                console.log('devcrew statusline\n');
                report(statuslineOn());
                console.log(`
  Claude Code shares its plan limits only with its status line, so devcrew now runs it:
  the dashboard gets the 5-hour and weekly usage, and the status line still shows yours
  (or a short one: model, 5h %, week %). It updates while you use Claude Code in a terminal.
  Undo with \`devcrew statusline --off\`.`);
            }
            return;
        }
        case 'projects': {
            const list = listProjects();
            if (!list.length)
                return void console.log('No projects yet. Run `devcrew init` inside a project.');
            for (const p of list)
                console.log(`${p.id}  ${p.name.padEnd(24)} ${p.watched ? '(watched) ' : ''}${p.path}`);
            return;
        }
        case 'mcp': {
            const project = process.env.DEVCREW_PROJECT || findProject(process.cwd()) || process.cwd();
            await runMcp(project, process.env.DEVCREW_ROLE);
            // Every editor starts this server: it brings the dashboard up (or updates it) in the background.
            void ensureServer().catch(() => { });
            return;
        }
        case 'update':
            process.exitCode = await update(!!flags.check);
            return;
        case 'uninstall':
            return uninstall(rest, flags);
        default:
            console.error(`Unknown command: ${command}\n`);
            console.log(HELP);
            process.exitCode = 1;
    }
}
main().catch((e) => {
    console.error(`devcrew: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
});
