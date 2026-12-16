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

/** The Claude Code permission rule that covers every tool of the devcrew MCP server (the `board_*` ones). */
export const MCP_ALLOW = 'mcp__devcrew';

const rules = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const coversDevcrew = (r: string) => r === MCP_ALLOW || r.startsWith(`${MCP_ALLOW}__`);

/**
 * Pre-approves the devcrew MCP tools in `permissions.allow`, so background subagents (which cannot ask)
 * can use the board. A rule the user put in `deny` or `ask` wins: nothing is added then.
 * Returns what happened: 'added', 'present' or 'blocked'.
 */
export function mergeClaudePermissions(settings: any): 'added' | 'present' | 'blocked' {
  const perms = settings.permissions;
  if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
    if ([...rules(perms.deny), ...rules(perms.ask)].some(coversDevcrew)) return 'blocked';
    if (rules(perms.allow).includes(MCP_ALLOW)) return 'present';
  }
  if (!perms || typeof perms !== 'object' || Array.isArray(perms)) settings.permissions = {};
  if (!Array.isArray(settings.permissions.allow)) settings.permissions.allow = [];
  settings.permissions.allow.push(MCP_ALLOW);
  return 'added';
}

/** Removes exactly devcrew's allow entry, and `allow`/`permissions` when that leaves them empty. */
export function removeClaudePermissions(settings: any) {
  const perms = settings.permissions;
  if (!perms || typeof perms !== 'object' || !Array.isArray(perms.allow)) return;
  perms.allow = perms.allow.filter((r: unknown) => r !== MCP_ALLOW);
  if (!perms.allow.length) delete perms.allow;
  if (!Object.keys(perms).length) delete settings.permissions;
}

export function syncClaude(project: string, roles: Role[], mcp: McpLaunch, changes: Changes, force: boolean) {
  for (const role of roles) writeOwned(changes, join(project, '.claude', 'agents', `${role.name}.md`), claudeAgent(role), force);
  const perm = { state: 'present' as ReturnType<typeof mergeClaudePermissions> };
  mergeJson(changes, join(project, '.claude', 'settings.json'), (d) => {
    mergeClaudeHooks(d);
    perm.state = mergeClaudePermissions(d);
  });
  if (perm.state === 'added') changes.info.push('Claude Code: board tools (mcp__devcrew) pre-approved in .claude/settings.json, so background subagents can use them.');
  else if (perm.state === 'blocked') changes.info.push('Claude Code: mcp__devcrew is in your deny/ask rules, so the board tools were not pre-approved (background subagents cannot use them).');
  mergeJson(changes, join(project, '.mcp.json'), (d) => {
    d.mcpServers ??= {};
    d.mcpServers.devcrew = { type: 'stdio', command: mcp.command, args: mcp.args };
  });
  upsertBlock(changes, join(project, 'CLAUDE.md'), '@.devcrew/TEAM.md');
}
