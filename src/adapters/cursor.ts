import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { stringifyFrontmatter } from '../frontmatter.js';
import { type Changes, MARKER, type McpLaunch, isDevcrewCommand, mergeJson, writeOwned } from '../files.js';
import type { Role } from '../roles.js';

export const CURSOR_EVENTS = [
  'sessionStart',
  'sessionEnd',
  'beforeSubmitPrompt',
  'postToolUse',
  'postToolUseFailure',
  'afterFileEdit',
  'subagentStart',
  'subagentStop',
  'afterAgentResponse',
  'stop',
] as const;

export function cursorAgent(role: Role): string {
  return stringifyFrontmatter(
    { name: role.name, description: role.description, model: 'inherit', readonly: role.readonly },
    `<!-- ${MARKER}: edit .devcrew/roles/${role.id}.md and run \`devcrew sync\` -->\n\n${role.prompt}\n`,
  );
}

/** Removes devcrew's entries from a Cursor hooks file, keeping everything else. */
export function removeCursorHooks(config: any) {
  config.version ??= 1;
  config.hooks ??= {};
  for (const event of Object.keys(config.hooks)) {
    const list = Array.isArray(config.hooks[event]) ? config.hooks[event] : [];
    const kept = list.filter((h: any) => !isDevcrewCommand(h.command));
    if (kept.length) config.hooks[event] = kept;
    else delete config.hooks[event];
  }
}

/**
 * Adds devcrew's hooks to a Cursor hooks file. devcrew installs them at user level
 * (~/.cursor/hooks.json): recent Cursor versions only run project hooks in trusted
 * workspaces, while user hooks always run. The hook itself stays silent outside
 * devcrew projects.
 */
export function mergeCursorHooks(config: any, hookPath: string) {
  removeCursorHooks(config);
  for (const event of CURSOR_EVENTS) (config.hooks[event] ??= []).push({ command: `node "${hookPath}" cursor`, timeout: 5 });
}

export function cursorHome(): string {
  return process.env.DEVCREW_CURSOR_HOME || join(homedir(), '.cursor');
}

export function cursorRule(team: string): string {
  return `---\ndescription: The project's agent team (devcrew) and its shared board\nalwaysApply: true\n---\n<!-- ${MARKER}: edit .devcrew/TEAM.md and run \`devcrew sync\` -->\n\n${team.trim()}\n`;
}

export function syncCursor(project: string, roles: Role[], team: string, mcp: McpLaunch, changes: Changes, force: boolean, userHook: string) {
  for (const role of roles) writeOwned(changes, join(project, '.cursor', 'agents', `${role.name}.md`), cursorAgent(role), force);
  // Older devcrew versions put the hooks in the project; they move to the user level.
  if (existsSync(join(project, '.cursor', 'hooks.json'))) mergeJson(changes, join(project, '.cursor', 'hooks.json'), removeCursorHooks);
  mergeJson(changes, join(cursorHome(), 'hooks.json'), (c) => mergeCursorHooks(c, userHook));
  mergeJson(changes, join(project, '.cursor', 'mcp.json'), (d) => {
    d.mcpServers ??= {};
    d.mcpServers.devcrew = { command: mcp.command, args: mcp.args };
  });
  writeOwned(changes, join(project, '.cursor', 'rules', 'devcrew.mdc'), cursorRule(team), force);
}
