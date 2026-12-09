import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Changes, MARKER, type McpLaunch, codexMcpFor, mergeJson, upsertTomlBlock, writeOwned } from '../files.js';
import { type PathCtx, hostCtx } from '../pathmap.js';
import type { Role } from '../roles.js';
import { removeClaudeHooks } from './claude.js';
import { syncAgentsMd } from './agentsmd.js';
export const CODEX_EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop', 'PermissionRequest'] as const;
/**
 * PermissionRequest: the hook prints nothing, which the docs define as "no decision" (Codex shows its
 * normal approval prompt). It must run synchronously (background hooks cannot take part in approvals).
 */
const TOOL_EVENTS = new Set(['PostToolUse', 'PermissionRequest']);
/** Run in the background so they never slow the agent. The ones that end something stay synchronous: a lost SubagentStop or Stop would leave a card open. */
const ASYNC_EVENTS = new Set(['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'SubagentStart']);
/**
 * Codex runs project hooks from the session's working directory and offers no project-root variable
 * (the docs suggest `git rev-parse`, which needs git and a POSIX-like shell), so like Kiro the command is relative.
 */
export const CODEX_PROJECT_HOOK = 'node .devcrew/hook.mjs codex';
export const CODEX_SUBFOLDER_NOTE = 'Codex runs project hooks from its working directory: start Codex at the project root (a session started in a subfolder cannot find .devcrew/hook.mjs).';
export function codexHome(): string {
  return process.env.DEVCREW_CODEX_HOME || process.env.CODEX_HOME || join(homedir(), '.codex');
}
// ---------- TOML strings ----------
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const NAMED: Record<string, string> = { '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r', '"': '\\"', '\\': '\\\\' };
const unicode = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
/** A TOML basic string on one line, every special character escaped. */
export function tomlString(text: string): string {
  const s = text.replace(LONE_SURROGATE, '\uFFFD').replace(/[\u0000-\u001f"\\\u007f]/g, (c) => NAMED[c] ?? unicode(c));
  return `"${s}"`;
}
/**
 * A TOML multi-line basic string (`"""`). Backslashes and control characters are escaped; a quote is
 * escaped only when it would make three in a row, so prompts stay readable. The text ends with a
 * newline, so a trailing quote never touches the closing delimiter.
 */
export function tomlMultiline(text: string): string {
  const clean = text.replace(/\r\n/g, '\n').replace(LONE_SURROGATE, '\uFFFD');
  let out = '';
  let quotes = 0;
  for (const c of clean) {
    if (c === '"') {
      if (quotes >= 2) {
        out += '\\"';
        quotes = 0;
      } else {
        out += '"';
        quotes++;
      }
      continue;
    }
    quotes = 0;
    if (c === '\n' || c === '\t') out += c;
    else if (c === '\\') out += '\\\\';
    else if (/[\u0000-\u001f\u007f]/.test(c)) out += NAMED[c] ?? unicode(c);
    else out += c;
  }
  return `"""\n${out.replace(/\n*$/, '')}\n"""`;
}
// ---------- agents ----------
const READONLY_NOTE =
  'You are a read-only role: do not create, edit, delete or move any file, and do not run commands that change the project or its git state. Investigate and report in your reply.';
export function codexAgent(role: Role): string {
  // No `model` key: roles only recommend a model level. Codex has no per-agent read-only sandbox, so the instruction says it.
  const instructions = role.readonly ? `${role.prompt}\n\n${READONLY_NOTE}` : role.prompt;
  return [
    `# ${MARKER}: edit .devcrew/roles/${role.id.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ')}.md and run \`devcrew sync\``,
    `name = ${tomlString(role.name)}`,
    `description = ${tomlString(role.description)}`,
    `developer_instructions = ${tomlMultiline(instructions)}`,
    '',
  ].join('\n');
}
// ---------- hooks.json ----------
/** Adds devcrew's hooks to a Codex hooks.json object, replacing older devcrew entries and keeping the user's. */
export function mergeCodexHooks(config: any, command = CODEX_PROJECT_HOOK) {
  removeClaudeHooks(config);
  config.hooks ??= {};
  for (const event of CODEX_EVENTS) {
    const handler: any = { type: 'command', command };
    if (ASYNC_EVENTS.has(event)) handler.async = true;
    // Codex clamps SessionEnd hooks to 3 seconds and warns when asked for more.
    handler.timeout = event === 'SessionEnd' ? 3 : 5;
    const group: any = TOOL_EVENTS.has(event) ? { matcher: '*', hooks: [handler] } : { hooks: [handler] };
    (config.hooks[event] ??= []).push(group);
  }
}
/** Removes devcrew's entries from a Codex hooks.json object. */
export const removeCodexHooks = removeClaudeHooks;
/** True when nothing is left in a hooks.json but devcrew's (now removed) part. */
export const codexHooksEmpty = (d: any) => !!d && typeof d === 'object' && !Array.isArray(d) && !Object.keys(d).length;
// ---------- MCP ----------
const MCP_TABLE = /^\s*\[\s*mcp_servers\s*\.\s*(?:devcrew|"devcrew"|'devcrew')\s*\]/m;
export function codexMcpLines(mcp: McpLaunch): string[] {
  return [
    `# ${MARKER}: edit .devcrew/ and run \`devcrew sync\``,
    '[mcp_servers.devcrew]',
    `command = ${tomlString(mcp.command)}`,
    `args = [${mcp.args.map(tomlString).join(', ')}]`,
  ];
}
export function syncCodex(project: string, roles: Role[], team: string, mcp: McpLaunch, changes: Changes, force: boolean, ctx: PathCtx = hostCtx()) {
  for (const role of roles) writeOwned(changes, join(project, '.codex', 'agents', `${role.name}.toml`), codexAgent(role), force);
  mergeJson(changes, join(project, '.codex', 'hooks.json'), (d) => mergeCodexHooks(d));
  upsertTomlBlock(changes, join(project, '.codex', 'config.toml'), codexMcpLines(codexMcpFor(project, mcp, ctx)), (outside) =>
    MCP_TABLE.test(outside) ? 'already defines [mcp_servers.devcrew] outside the devcrew section; remove it or rename it, then run devcrew sync' : null,
  );
  syncAgentsMd(changes, project, team);
}
