import { existsSync, lstatSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { type FrontValue, stringifyFrontmatter } from '../frontmatter.js';
import { type Changes, MARKER, type McpLaunch, atomicWrite, isDevcrewMcpEntry, isSymlink, wslBridgeLaunch, mergeJson, writeOwned } from '../files.js';
import { type PathCtx, hostCtx } from '../pathmap.js';
import { homeDir } from '../paths.js';
import type { Role } from '../roles.js';
import { currentWindowsHome } from '../spool.js';
import { syncAgentsMd } from './agentsmd.js';
/**
 * Google Antigravity (IDE, App and CLI share one customization format). Project files live in `.agents/`:
 * `agents/<name>.md` (subagents), `hooks.json`, `rules/*.md`. There is no per-project MCP file.
 */
/** The key devcrew owns inside hooks.json (a map of hook name to events). */
export const AGY_HOOK_NAME = 'devcrew';
/**
 * Events whose handlers are a flat list `[{type, command, timeout}]`. Writing the grouped shape for
 * one of these makes Antigravity reject the WHOLE hooks file.
 */
export const AGY_FLAT_EVENTS = ['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop'] as const;
/** Events whose handlers sit in groups `[{matcher, hooks: [handler]}]`. */
export const AGY_GROUPED_EVENTS = ['PostToolUse'] as const;
/**
 * PreToolUse is never registered: its stdout contract needs a `decision`, and an empty answer BLOCKED
 * the tool call in a real run. Every other event fails open.
 */
export const AGY_NEVER_EVENTS = ['PreToolUse'] as const;
/** Hook commands run with hooks.json's own folder as working directory, so `.agents/hooks.json` reaches `.devcrew` one level up. */
export const AGY_PROJECT_HOOK = 'node ../.devcrew/hook.mjs antigravity';
/**
 * Antigravity reads AGENTS.md (shared with Codex). Flip to true to also write `.agents/rules/devcrew.md`
 * (`trigger: always_on`) if a live test shows AGENTS.md is not read.
 */
export const AGY_RULES_FILE = false;
export const AGY_RULES_PATH = join('.agents', 'rules', 'devcrew.md');
export const AGY_NOTE =
  'Antigravity asks to trust the workspace the first time (accept it so project hooks load). It reloads customizations on the next turn. The devcrew MCP entry is global (~/.gemini/config/mcp_config.json) and runs `devcrew` from the editor\'s PATH (a Windows profile uses wsl.exe with absolute paths).';
export function geminiHome(): string {
  return process.env.DEVCREW_GEMINI_HOME || join(homedir(), '.gemini');
}
// ---------- agents ----------
const WRITE_TOOLS = new Set(['edit_file', 'write_file']);
const TOOL_MAP: Record<string, string[]> = {
  read: ['read_file'],
  write: ['edit_file', 'write_file'],
  shell: ['run_command', 'manage_task'],
  web: ['search_web'],
};
/** The Antigravity tools of a role, from its Kiro tool list (an omitted `tools` would leave only a small read-only set). */
export function antigravityTools(role: Role): string[] {
  const out: string[] = [];
  for (const k of role.kiroTools) for (const t of TOOL_MAP[k] ?? []) if (!out.includes(t) && !(role.readonly && WRITE_TOOLS.has(t))) out.push(t);
  return out;
}
export function antigravityAgent(role: Role): string {
  const data: Record<string, FrontValue> = { name: role.name, description: role.description, subagent: true, mainAgent: false, tools: antigravityTools(role) };
  return stringifyFrontmatter(data, `<!-- ${MARKER}: edit .devcrew/roles/${role.id}.md and run \`devcrew sync\` -->\n\n${role.prompt}\n`);
}
export function antigravityRules(team: string): string {
  return `---\ntrigger: always_on\n---\n<!-- ${MARKER}: edit .devcrew/TEAM.md and run \`devcrew sync\` -->\n\n${team.trim()}\n`;
}
// ---------- hooks.json ----------
/** devcrew's entry for a hooks.json: flat events and grouped events, each in the shape Antigravity requires. */
export function antigravityHookEntry(command: string): Record<string, any[]> {
  const handler = () => ({ type: 'command', command, timeout: 5 });
  const entry: Record<string, any[]> = {};
  for (const event of AGY_FLAT_EVENTS) entry[event] = [handler()];
  for (const event of AGY_GROUPED_EVENTS) entry[event] = [{ matcher: '*', hooks: [handler()] }];
  return entry;
}
/** Sets devcrew's key in a hooks.json object and leaves every other hook name as it is. */
export function mergeAgyHooks(config: any, command = AGY_PROJECT_HOOK) {
  config[AGY_HOOK_NAME] = antigravityHookEntry(command);
}
/** Removes devcrew's key (and only that) from a hooks.json object. */
export function removeAgyHooks(config: any) {
  if (!config || typeof config !== 'object') return;
  // Only the entry devcrew wrote: a user's own `devcrew` hook name stays.
  if (JSON.stringify(config[AGY_HOOK_NAME] ?? null).includes('hook.mjs')) delete config[AGY_HOOK_NAME];
}
// ---------- global MCP (~/.gemini/config/mcp_config.json) ----------
export interface GeminiTarget {
  /** The `.gemini` folder. */
  home: string;
  /** How this profile's Antigravity starts the server. */
  launch: McpLaunch;
  /** A Windows profile seen from WSL. */
  windows: boolean;
}
export const geminiMcpFile = (home: string) => join(home, 'config', 'mcp_config.json');
export const geminiHooksFile = (home: string) => join(home, 'config', 'hooks.json');
/**
 * The folders whose global MCP file devcrew writes (and uninstall cleans): `DEVCREW_GEMINI_HOME` alone when
 * set (an explicit choice, never widened), else `~/.gemini`; inside WSL also the CURRENT Windows
 * user's `.gemini` folder (never another profile), started through `wsl.exe` because a Windows process cannot run a Linux `devcrew`.
 */
export function geminiTargets(mcp: McpLaunch, ctx: PathCtx = hostCtx(), env: NodeJS.ProcessEnv = process.env, home = homedir()): GeminiTarget[] {
  if (env.DEVCREW_GEMINI_HOME) return [{ home: env.DEVCREW_GEMINI_HOME, launch: mcp, windows: false }];
  const out: GeminiTarget[] = [{ home: join(home, '.gemini'), launch: mcp, windows: false }];
  const profile = currentWindowsHome(ctx);
  if (profile) {
    const gemini = join(profile, '.gemini');
    try {
      if (lstatSync(gemini).isDirectory()) out.push({ home: gemini, launch: wslBridgeLaunch(ctx), windows: true });
    } catch {}
  }
  return out;
}
/** devcrew never writes through a symlink: the file itself or its `config` folder may not be one. */
export function geminiSymlinked(file: string): boolean {
  return isSymlink(file) || isSymlink(dirname(file));
}
const SYMLINK_NOTE = 'is (or sits in) a symlink, left alone';
/** What devcrew found when it first wrote a global file, so uninstall knows what it may delete. */
const stateFile = () => join(homeDir(), 'gemini-files.json');
function readState(): Record<string, 'created' | 'empty'> {
  try {
    const d = JSON.parse(readFileSync(stateFile(), 'utf8'));
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
}
function remember(file: string) {
  const state = readState();
  if (state[file]) return;
  if (existsSync(file)) {
    if (readFileSync(file, 'utf8').trim()) return;
    state[file] = 'empty';
  } else state[file] = 'created';
  atomicWrite(stateFile(), JSON.stringify(state, null, 2) + '\n');
}
function forget(file: string) {
  const state = readState();
  if (!(file in state)) return;
  delete state[file];
  if (Object.keys(state).length) atomicWrite(stateFile(), JSON.stringify(state, null, 2) + '\n');
  else if (existsSync(stateFile())) atomicWrite(stateFile(), '{}\n');
}
/** Adds (or refreshes) devcrew's entry in each target's mcp_config.json. Other servers are never touched. */
export function syncGeminiMcp(changes: Changes, targets: GeminiTarget[]) {
  for (const t of targets) {
    const file = geminiMcpFile(t.home);
    if (geminiSymlinked(file)) {
      changes.add(file, 'skipped', SYMLINK_NOTE);
      continue;
    }
    if (existsSync(file) && statSync(file).isDirectory()) {
      changes.add(file, 'skipped', 'is a folder, left alone');
      continue;
    }
    remember(file);
    mergeJson(changes, file, (d) => {
      d.mcpServers = d.mcpServers && typeof d.mcpServers === 'object' && !Array.isArray(d.mcpServers) ? d.mcpServers : {};
      d.mcpServers.devcrew = { command: t.launch.command, args: t.launch.args, env: {} };
    });
    const last = changes.list[changes.list.length - 1];
    if (last && t.windows && last.result !== 'skipped') last.note ??= 'Windows profile: starts devcrew through wsl.exe';
  }
}
/**
 * Takes devcrew's entry out of each target's mcp_config.json. The file goes only when nothing else is left in
 * it and devcrew had created it; a file that was empty (0 bytes) before is put back empty.
 */
export function removeGeminiMcp(changes: Changes, targets: GeminiTarget[]) {
  const state = readState();
  for (const t of targets) {
    const file = geminiMcpFile(t.home);
    try {
      if (geminiSymlinked(file)) {
        if (existsSync(file)) changes.add(file, 'skipped', SYMLINK_NOTE);
        continue;
      }
      if (!existsSync(file) || !statSync(file).isFile()) continue;
      const before = readFileSync(file, 'utf8');
      let data: any;
      if (!before.trim()) data = {};
      else
        try {
          data = JSON.parse(before);
        } catch {
          changes.add(file, 'skipped', 'is not valid JSON, left as it is: remove the devcrew entries by hand');
          continue;
        }
      if (!data?.mcpServers || typeof data.mcpServers !== 'object' || !('devcrew' in data.mcpServers)) continue;
      if (!isDevcrewMcpEntry(data.mcpServers.devcrew)) {
        changes.add(file, 'skipped', 'the "devcrew" entry was not written by devcrew, left as it is');
        continue;
      }
      delete data.mcpServers.devcrew;
      if (!Object.keys(data.mcpServers).length) delete data.mcpServers;
      const emptied = !data || (typeof data === 'object' && !Object.keys(data).length);
      if (emptied && state[file] === 'created') {
        rmSync(file);
        changes.add(file, 'removed');
      } else if (emptied && state[file] === 'empty') {
        atomicWrite(file, '');
        changes.add(file, 'updated', 'devcrew entry removed, the file is empty again');
      } else {
        atomicWrite(file, JSON.stringify(data, null, 2) + '\n');
        changes.add(file, 'updated', 'devcrew entry removed');
      }
      forget(file);
    } catch {}
  }
}
// ---------- sync ----------
export function syncAntigravity(project: string, roles: Role[], team: string, mcp: McpLaunch, changes: Changes, force: boolean, targets: GeminiTarget[] = geminiTargets(mcp)) {
  for (const role of roles) writeOwned(changes, join(project, '.agents', 'agents', `${role.name}.md`), antigravityAgent(role), force);
  mergeJson(changes, join(project, '.agents', 'hooks.json'), (d) => mergeAgyHooks(d));
  syncAgentsMd(changes, project, team);
  if (AGY_RULES_FILE) writeOwned(changes, join(project, AGY_RULES_PATH), antigravityRules(team), force);
  syncGeminiMcp(changes, targets);
}
