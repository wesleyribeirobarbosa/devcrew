#!/usr/bin/env node
import { exec } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TOOLS, init, sync } from './init.js';
import { runMcp } from './mcp.js';
import { PACKAGE_ROOT, defaultPort } from './paths.js';
import { findProject, listProjects } from './registry.js';
const VERSION = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
const HELP = `devcrew ${VERSION}: a fixed dev team of agents (PO, Tech Lead, Dev, QA) for Claude Code, Cursor and Kiro, with a local dashboard.

Usage
  devcrew init [dir]     Add the team to a project and set up every editor
  devcrew sync [dir]     Rewrite the editor files (after editing a role, or updating devcrew)
  devcrew serve          Start the dashboard (http://127.0.0.1:4747)
  devcrew watch [--off]  Also show Claude Code and Cursor activity in every other project
  devcrew statusline [--off]  Show Claude Code's plan limits (5-hour window, week) on the dashboard
  devcrew projects       List the projects the dashboard knows
  devcrew mcp            Run the board MCP server (editors start this themselves)

Options
  --tools claude,cursor,kiro   Only these editors (default: all three)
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
            else if (['tools', 'port'].includes(k) && argv[i + 1] && !argv[i + 1].startsWith('--'))
                flags[k] = argv[++i];
            else
                flags[k] = true;
        }
        else if (a === '-h')
            flags.help = true;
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
const SYMBOL = { created: '+', updated: '~', unchanged: '=', skipped: '!' };
function report(changes) {
    for (const c of changes.list) {
        if (c.result === 'unchanged' && !c.note)
            continue;
        console.log(`  ${SYMBOL[c.result]} ${c.file}${c.note ? `  (${c.note})` : ''}`);
    }
    if (changes.list.every((c) => c.result === 'unchanged' && !c.note))
        console.log('  Everything is up to date.');
    const skipped = changes.list.filter((c) => c.result === 'skipped').length;
    if (skipped)
        console.log(`\n  ${skipped} file(s) skipped. Run again with --force to overwrite them.`);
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
            report(init(dir, { tools: tools(flags.tools), force: !!flags.force }));
            console.log(`
  The team is ready: po, tech-lead, dev, security and qa are subagents in Claude Code, Cursor and Kiro,
  and the board moves on its own as they work.
  Edit .devcrew/roles/*.md to shape them, then run \`devcrew sync\`.
  Start the dashboard with \`devcrew serve\` and restart your editors so they load the hooks.`);
            return;
        }
        case 'sync': {
            const dir = findProject(resolve(rest[0] ?? '.')) ?? resolve(rest[0] ?? '.');
            console.log(`devcrew sync ${dir}\n`);
            report(sync(dir, { tools: tools(flags.tools), force: !!flags.force }));
            return;
        }
        case 'serve':
        case 'start': {
            const { startServer } = await import('./server/http.js');
            const port = flags.port ? Number(flags.port) : defaultPort();
            const host = typeof flags.host === 'string' ? flags.host : '127.0.0.1';
            const { url } = await startServer({ port, host }).catch((e) => {
                if (e?.code === 'EADDRINUSE')
                    throw new Error(`Port ${port} is in use. Is devcrew already running? Use --port to pick another.`);
                throw e;
            });
            console.log(`devcrew dashboard: ${url}`);
            const known = listProjects();
            console.log(known.length ? `Projects: ${known.map((p) => p.name).join(', ')}` : 'No projects yet. Run `devcrew init` inside a project.');
            if (flags.open)
                open(url);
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
  The dashboard now shows Claude Code and Cursor activity in every project, not only
  the ones with a devcrew team. Restart the editors to load the hooks.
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
            return;
        }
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
