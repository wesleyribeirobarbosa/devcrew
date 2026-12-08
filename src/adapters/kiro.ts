import { join } from 'node:path';
import { stringifyFrontmatter } from '../frontmatter.js';
import { type Changes, MARKER, type McpLaunch, mergeJson, writeOwned } from '../files.js';
import type { Role } from '../roles.js';

export const KIRO_TRIGGERS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostFileSave', 'PreTaskExec', 'PostTaskExec', 'Stop'] as const;
/**
 * PreToolUse only for the tools that run a subagent (Kiro matches it as a regular expression
 * against the tool id): it is the subagent's start, which Kiro reports in no other way.
 */
export const KIRO_SUBAGENT_MATCHER = 'invoke_sub_agent|invokeSubAgent|subagent_';

export function kiroAgent(role: Role): string {
  return stringifyFrontmatter(
    { name: role.name, description: role.description, tools: role.kiroTools },
    `<!-- ${MARKER}: edit .devcrew/roles/${role.id}.md and run \`devcrew sync\` -->\n\n${role.prompt}\n`,
  );
}

export function kiroHooks(): string {
  const hooks = KIRO_TRIGGERS.map((trigger) => ({
    name: `devcrew ${trigger}`,
    description: `${MARKER}: forwards ${trigger} to the devcrew dashboard`,
    trigger,
    ...(trigger === 'PostToolUse' ? { matcher: '*' } : trigger === 'PreToolUse' ? { matcher: KIRO_SUBAGENT_MATCHER } : {}),
    action: { type: 'command', command: 'node .devcrew/hook.mjs kiro' },
    timeout: 5,
    enabled: true,
  }));
  return JSON.stringify({ version: 'v1', hooks }, null, 2) + '\n';
}

export function kiroSteering(team: string): string {
  return `---\ninclusion: always\n---\n<!-- ${MARKER}: edit .devcrew/TEAM.md and run \`devcrew sync\` -->\n\n${team.trim()}\n`;
}

export function syncKiro(project: string, roles: Role[], team: string, mcp: McpLaunch, changes: Changes, force: boolean) {
  for (const role of roles) writeOwned(changes, join(project, '.kiro', 'agents', `${role.name}.md`), kiroAgent(role), force);
  writeOwned(changes, join(project, '.kiro', 'hooks', 'devcrew.json'), kiroHooks(), force);
  writeOwned(changes, join(project, '.kiro', 'steering', 'devcrew.md'), kiroSteering(team), force);
  mergeJson(changes, join(project, '.kiro', 'settings', 'mcp.json'), (d) => {
    d.mcpServers ??= {};
    d.mcpServers.devcrew = { command: mcp.command, args: mcp.args, disabled: false };
  });
}
