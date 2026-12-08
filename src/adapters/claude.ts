import { join } from 'node:path';
import { type FrontValue, stringifyFrontmatter } from '../frontmatter.js';
import { type Changes, MARKER, type McpLaunch, isDevcrewCommand, mergeJson, upsertBlock, writeOwned } from '../files.js';
import type { Role } from '../roles.js';

export const CLAUDE_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'SessionEnd',
  // An agent waiting for you to approve something.
  'PermissionRequest',
  'Notification',
] as const;

const TOOL_EVENTS = new Set(['PostToolUse', 'PostToolUseFailure', 'PermissionRequest']);

export function claudeAgent(role: Role): string {
  const data: Record<string, FrontValue> = { name: role.name, description: role.description, model: 'inherit' };
  if (role.readonly) data.disallowedTools = 'Write, Edit, NotebookEdit';
  return stringifyFrontmatter(data, `<!-- ${MARKER}: edit .devcrew/roles/${role.id}.md and run \`devcrew sync\` -->\n\n${role.prompt}\n`);
}

/** Adds devcrew's hooks to a Claude Code settings object, replacing older devcrew entries. */
export const PROJECT_HOOK = 'node "$CLAUDE_PROJECT_DIR/.devcrew/hook.mjs" claude';

export function mergeClaudeHooks(settings: any, command = PROJECT_HOOK) {
  settings.hooks ??= {};
  for (const event of Object.keys(settings.hooks)) {
    const groups = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
    const kept = groups
      .map((g: any) => ({ ...g, hooks: (g.hooks ?? []).filter((h: any) => !isDevcrewCommand(h.command)) }))
      .filter((g: any) => g.hooks.length);
    if (kept.length) settings.hooks[event] = kept;
    else delete settings.hooks[event];
  }
  for (const event of CLAUDE_EVENTS) {
    const group: any = {
      hooks: [{ type: 'command', command, async: true, timeout: 5 }],
    };
    if (TOOL_EVENTS.has(event)) group.matcher = '*';
    (settings.hooks[event] ??= []).push(group);
  }
}

/** Removes devcrew's hook entries from a Claude Code settings object. */
export function removeClaudeHooks(settings: any) {
  if (!settings.hooks) return;
  for (const event of Object.keys(settings.hooks)) {
    const groups = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
    const kept = groups
      .map((g: any) => ({ ...g, hooks: (g.hooks ?? []).filter((h: any) => !isDevcrewCommand(h.command)) }))
      .filter((g: any) => g.hooks.length);
    if (kept.length) settings.hooks[event] = kept;
    else delete settings.hooks[event];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
}

export function syncClaude(project: string, roles: Role[], mcp: McpLaunch, changes: Changes, force: boolean) {
  for (const role of roles) writeOwned(changes, join(project, '.claude', 'agents', `${role.name}.md`), claudeAgent(role), force);
  mergeJson(changes, join(project, '.claude', 'settings.json'), (d) => mergeClaudeHooks(d));
  mergeJson(changes, join(project, '.mcp.json'), (d) => {
    d.mcpServers ??= {};
    d.mcpServers.devcrew = { type: 'stdio', command: mcp.command, args: mcp.args };
  });
  upsertBlock(changes, join(project, 'CLAUDE.md'), '@.devcrew/TEAM.md');
}
