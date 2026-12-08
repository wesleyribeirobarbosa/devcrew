import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mergeClaudeHooks, removeClaudeHooks } from './adapters/claude.js';
import { cursorHome, mergeCursorHooks } from './adapters/cursor.js';
import { Changes, mergeJson, writeOwned } from './files.js';
import { TEMPLATES, homeDir } from './paths.js';
export function claudeHome() {
    return process.env.DEVCREW_CLAUDE_HOME || join(homedir(), '.claude');
}
export function watchFlag() {
    return join(homeDir(), 'watch-all');
}
export function watching() {
    return existsSync(watchFlag());
}
/** The hook copy used by user-level hooks. */
export function installUserHook(changes) {
    mkdirSync(homeDir(), { recursive: true });
    const file = join(homeDir(), 'hook.mjs');
    writeOwned(changes, file, readFileSync(join(TEMPLATES, 'hook.mjs'), 'utf8'), true);
    return file;
}
/**
 * Watch every project, not only devcrew ones: user-level hooks for Claude Code
 * (~/.claude/settings.json) and Cursor (~/.cursor/hooks.json). Kiro has no user-level
 * hooks, so Kiro is watched in projects with `devcrew init` only.
 */
export function watchOn() {
    const changes = new Changes(homedir());
    const hook = installUserHook(changes);
    writeFileSync(watchFlag(), 'devcrew watch: report every project\n');
    mergeJson(changes, join(claudeHome(), 'settings.json'), (d) => mergeClaudeHooks(d, `node "${hook}" claude --global`));
    mergeJson(changes, join(cursorHome(), 'hooks.json'), (d) => mergeCursorHooks(d, hook));
    return changes;
}
/** Back to devcrew projects only. The Cursor user hook stays: devcrew projects need it. */
export function watchOff() {
    const changes = new Changes(homedir());
    rmSync(watchFlag(), { force: true });
    const settings = join(claudeHome(), 'settings.json');
    if (existsSync(settings))
        mergeJson(changes, settings, removeClaudeHooks);
    return changes;
}
const statuslineState = () => join(homeDir(), 'statusline.json');
/**
 * Claude Code shares its plan limits (5-hour window, week) only with its status line. This
 * points the status line at devcrew's hook, which passes them to the dashboard and then
 * prints your previous status line (kept in ~/.devcrew/statusline.json) or a short one.
 */
export function statuslineOn() {
    const changes = new Changes(homedir());
    const hook = installUserHook(changes);
    const command = `node "${hook}" statusline`;
    mergeJson(changes, join(claudeHome(), 'settings.json'), (d) => {
        const current = d.statusLine;
        if (current?.command && !String(current.command).includes('statusline') && !existsSync(statuslineState()))
            writeFileSync(statuslineState(), JSON.stringify({ previous: current }, null, 2) + '\n');
        d.statusLine = { type: 'command', command, padding: current?.padding ?? 0 };
    });
    return changes;
}
/** Gives Claude Code its previous status line back (or none). */
export function statuslineOff() {
    const changes = new Changes(homedir());
    const settings = join(claudeHome(), 'settings.json');
    let previous = null;
    try {
        previous = JSON.parse(readFileSync(statuslineState(), 'utf8')).previous ?? null;
    }
    catch { }
    if (existsSync(settings))
        mergeJson(changes, settings, (d) => {
            if (!String(d.statusLine?.command ?? '').includes('hook.mjs" statusline'))
                return;
            if (previous)
                d.statusLine = previous;
            else
                delete d.statusLine;
        });
    rmSync(statuslineState(), { force: true });
    return changes;
}
