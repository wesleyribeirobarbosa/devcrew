import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mergeClaudeHooks, removeClaudeHooks } from './adapters/claude.js';
import { cursorHome, mergeCursorHooks } from './adapters/cursor.js';
import { Changes, mergeJson, writeOwned } from './files.js';
import { TEMPLATES, homeDir } from './paths.js';

export function claudeHome(): string {
  return process.env.DEVCREW_CLAUDE_HOME || join(homedir(), '.claude');
}

export function watchFlag(): string {
  return join(homeDir(), 'watch-all');
}

export function watching(): boolean {
  return existsSync(watchFlag());
}

/** The hook copy used by user-level hooks. */
export function installUserHook(changes: Changes): string {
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
export function watchOn(): Changes {
  const changes = new Changes(homedir());
  const hook = installUserHook(changes);
  writeFileSync(watchFlag(), 'devcrew watch: report every project\n');
  mergeJson(changes, join(claudeHome(), 'settings.json'), (d) => mergeClaudeHooks(d, `node "${hook}" claude --global`));
  mergeJson(changes, join(cursorHome(), 'hooks.json'), (d) => mergeCursorHooks(d, hook));
  return changes;
}

/** Back to devcrew projects only. The Cursor user hook stays: devcrew projects need it. */
export function watchOff(): Changes {
  const changes = new Changes(homedir());
  rmSync(watchFlag(), { force: true });
  const settings = join(claudeHome(), 'settings.json');
  if (existsSync(settings)) mergeJson(changes, settings, removeClaudeHooks);
  return changes;
}
