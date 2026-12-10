import { type PathCtx, foreignPrefixes, hostCtx, relativeTo } from '../pathmap.js';
import type { Tokens } from './usage.js';

/** Turns raw hook payloads from Claude Code, Cursor, Kiro, Codex and Antigravity into one event shape for the dashboard. */

export type Source = 'claude' | 'cursor' | 'kiro' | 'codex' | 'antigravity' | 'devcrew';

export type Kind =
  | 'session.start'
  | 'session.end'
  | 'prompt'
  | 'tool'
  | 'tool.error'
  | 'file.edit'
  | 'subagent.start'
  | 'subagent.stop'
  | 'response'
  | 'task.start'
  | 'task'
  | 'stop'
  | 'board'
  | 'usage'
  | 'waiting'
  | 'other';

export interface CrewEvent {
  id: string;
  at: number;
  source: Source;
  kind: Kind;
  /** Absolute project path, when known. */
  project: string | null;
  session: string | null;
  /** Role (agent) that produced the event, when known. */
  role: string | null;
  tool?: string;
  title: string;
  detail?: string;
  file?: string;
  ok?: boolean;
  /** The model that produced the event, when the editor says. */
  model?: string;
  /** Tokens this event used (Cursor reports them with each response). */
  tokens?: Partial<Tokens>;
  /** kind "usage": the session's tokens per model so far (Claude Code, read from the transcript). */
  models?: Record<string, Tokens>;
  /** kind "usage": the model of the session's last assistant message (Claude Code). */
  current?: string;
  /** Board card ids (C-001…) mentioned by the event. */
  refs?: string[];
  /** kind "subagent.stop": the role's last `VERDICT: pass|fail`, read from its full reply (the detail may be clipped). */
  verdict?: 'pass' | 'fail';
  /**
   * The subagent instance behind the event: the editor's own id when it gives one, else (start
   * and stop only) a made-up `<role>#<n>` the store pairs in order.
   */
  agent?: string;
  /** The board card (C-001…) the session works on, set once the automatic board has run. */
  card?: string;
  /** The column that card is in after the event. */
  column?: string;
}

export interface HookEnvelope {
  tool?: string;
  at?: number;
  cwd?: string;
  projectDir?: string;
  role?: string;
  /** Where the hook ran. Absent in hooks older than 0.10. */
  host?: { platform?: string; distro?: string | null };
  data?: any;
}

let seq = 0;
export function eventId(): string {
  seq = (seq + 1) % 1e6;
  return `${Date.now().toString(36)}-${seq.toString(36)}`;
}

export function clip(value: unknown, max = 400): string {
  const s = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}

const TAIL = 400;
/**
 * Like clip, but keeps line breaks: for prompts, replies and findings people read in full.
 * A long text keeps its end too (roles finish with their verdict): the head, "…", the last lines.
 */
export function clipText(value: unknown, max = 4000): string {
  const s = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
  const tidy = s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (tidy.length <= max) return tidy;
  if (max < 1000) return tidy.slice(0, max - 1) + '…';
  return `${tidy.slice(0, max - TAIL - 3).trimEnd()}\n…\n${tidy.slice(-TAIL).trimStart()}`;
}

/** The last `VERDICT: pass` or `VERDICT: fail` in a text (QA and Security end with one). */
export function verdict(text: unknown): 'pass' | 'fail' | null {
  const s = typeof text === 'string' ? text : text == null ? '' : JSON.stringify(text);
  let last: 'pass' | 'fail' | null = null;
  for (const m of s.matchAll(/VERDICT:\s*\**\s*(pass|fail)/gi)) last = m[1].toLowerCase() as 'pass' | 'fail';
  return last;
}

/** Sets the event's detail (clipped) and its verdict (from the whole text). */
function reply(e: CrewEvent, text: unknown) {
  if (text == null || text === '') return;
  e.detail = clipText(text, 2000);
  const v = verdict(text);
  if (v) e.verdict = v;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit', 'write', 'fsWrite', 'fsAppend', 'fs_write', 'fs_append', 'strReplace', 'str_replace', 'create_file', 'delete_file', 'deleteFile']);

/**
 * Kiro runs a subagent as a tool (`invoke_sub_agent`, or `subagent_<name>` for its own ones) and
 * reports it once, after it finished. The agent's name is in the tool input.
 */
export function kiroSubagent(name: string, input: any): string | null {
  if (typeof name !== 'string') return null;
  if (name.startsWith('subagent_')) return name.slice('subagent_'.length) || null;
  if (name !== 'invoke_sub_agent' && name !== 'invokeSubAgent') return null;
  const i = input && typeof input === 'object' ? input : {};
  const named = i.name ?? i.agentName ?? i.agent_name ?? i.agent ?? i.subagent_type ?? i.subagentName;
  if (typeof named === 'string' && named.trim()) return named.trim();
  const first = Object.values(i).find((v) => typeof v === 'string' && /^[\w.-]{1,60}$/.test(v));
  return typeof first === 'string' ? first : 'subagent';
}

/** A short human line for a tool call: the command, the file, the pattern, the URL… */
export function describeTool(name: string, input: any): { title: string; file?: string } {
  const i = input && typeof input === 'object' ? input : {};
  const file = i.file_path ?? i.path ?? i.notebook_path ?? i.target_file ?? i.filePath;
  if (/^(Bash|Shell|run_terminal_cmd|executeBash|shell|execute_bash)$/i.test(name) && i.command) return { title: clip(i.command, 160) };
  if (file) return { title: `${name} ${clip(file, 160)}`, file: typeof file === 'string' ? file : undefined };
  if (i.pattern) return { title: `${name} ${clip(i.pattern, 120)}` };
  if (i.url) return { title: `${name} ${clip(i.url, 160)}` };
  if (i.query) return { title: `${name} ${clip(i.query, 120)}` };
  if (i.subagent_type) return { title: `${name} → ${i.subagent_type}${i.description ? `: ${clip(i.description, 100)}` : ''}` };
  if (i.description) return { title: `${name} ${clip(i.description, 120)}` };
  const first = Object.values(i).find((v) => typeof v === 'string');
  return { title: first ? `${name} ${clip(first, 120)}` : name };
}

function base(env: HookEnvelope, source: Source, data: any): CrewEvent {
  return {
    id: eventId(),
    at: typeof env.at === 'number' ? env.at : Date.now(),
    source,
    kind: 'other',
    project: null,
    session: null,
    role: env.role || null,
    title: '',
  };
}

function claude(env: HookEnvelope, d: any): CrewEvent {
  const e = base(env, 'claude', d);
  e.project = env.projectDir || d.cwd || env.cwd || null;
  e.session = d.session_id ?? null;
  if (d.agent_type && d.agent_id) e.role = d.agent_type;
  if (typeof d.agent_id === 'string' && d.agent_id) e.agent = d.agent_id;
  const model = typeof d.model === 'string' ? d.model : d.model?.id;
  if (model) e.model = model;
  switch (d.hook_event_name) {
    case 'SessionStart':
      e.kind = 'session.start';
      e.title = `Session started${d.source ? ` (${d.source})` : ''}`;
      break;
    case 'SessionEnd':
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    case 'UserPromptSubmit':
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const t = describeTool(d.tool_name, d.tool_input);
      e.kind = d.hook_event_name === 'PostToolUseFailure' ? 'tool.error' : EDIT_TOOLS.has(d.tool_name) ? 'file.edit' : 'tool';
      e.tool = d.tool_name;
      e.title = t.title;
      e.file = t.file;
      e.ok = e.kind !== 'tool.error';
      if (d.error) e.detail = clip(d.error, 1200);
      break;
    }
    case 'PermissionRequest': {
      e.kind = 'waiting';
      e.tool = d.tool_name;
      e.title = `Waiting for approval: ${describeTool(d.tool_name, d.tool_input).title}`;
      break;
    }
    case 'Notification': {
      // Only the ones that need you now: a permission prompt or a question (not "idle").
      const type = String(d.notification_type ?? '');
      if (type === 'permission_prompt' || type === 'elicitation_dialog' || (!type && /permission|approv/i.test(String(d.message ?? '')))) {
        e.kind = 'waiting';
        e.title = clip(d.message || 'Waiting for your approval', 200);
      } else {
        e.title = 'Notification';
      }
      break;
    }
    case 'SubagentStart':
      e.kind = 'subagent.start';
      e.role = d.agent_type || e.role;
      e.title = `${d.agent_type || 'subagent'} started`;
      break;
    case 'SubagentStop':
      e.kind = 'subagent.stop';
      e.role = d.agent_type || e.role;
      e.title = `${d.agent_type || 'subagent'} finished`;
      reply(e, d.last_assistant_message);
      break;
    case 'Stop':
      e.kind = 'stop';
      e.title = 'Turn finished';
      if (d.last_assistant_message) e.detail = clipText(d.last_assistant_message, 2000);
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}

const CURSOR_MAX = 500;
const CURSOR_ORPHAN_MS = 15 * 60 * 1000;

/** Links Cursor subagent conversations (separate ids, no parent field) back to the root chat. */
export class CursorState {
  /** Conversations that received a user prompt. */
  roots = new Set<string>();
  /** Root conversation id -> workspace root path from hooks. */
  rootProject = new Map<string, string>();
  /** Subagent conversation id -> parent root. */
  children = new Map<string, { root: string; role: string | null; agent: string }>();
  /** Parent root -> subagents started but not yet seen editing (FIFO). */
  pending = new Map<string, { role: string | null; agent: string; at: number }[]>();

  notePrompt(id: string, project: string | null) {
    this.roots.add(id);
    if (project) this.rootProject.set(id, project);
    if (this.roots.size > CURSOR_MAX) {
      const drop = this.roots.values().next().value!;
      this.roots.delete(drop);
      this.rootProject.delete(drop);
      this.pending.delete(drop);
    }
  }

  noteSubagentStart(root: string, role: string | null, agent: string) {
    const q = this.pending.get(root) ?? [];
    q.push({ role, agent, at: Date.now() });
    this.pending.set(root, q);
  }

  onSubagentStop(root: string, role: string | null, agent?: string) {
    const q = this.pending.get(root);
    if (!q?.length) return;
    let i = agent ? q.findIndex((p) => p.agent === agent) : -1;
    if (i === -1 && role) i = q.findIndex((p) => p.role === role);
    if (i >= 0) q.splice(i, 1);
  }

  /** Cursor child hooks carry no parent id: attach to the latest pending subagent on a matching project. */
  claimOrphan(childId: string, project: string | null): { root: string; role: string | null; agent: string } | undefined {
    if (this.roots.has(childId)) return undefined;
    const known = this.children.get(childId);
    if (known) return known;
    const now = Date.now();
    let best: { root: string; p: { role: string | null; agent: string; at: number } } | null = null;
    for (const [root, q] of this.pending) {
      const rp = this.rootProject.get(root);
      if (project && rp && rp !== project) continue;
      for (const p of q) {
        if (now - p.at > CURSOR_ORPHAN_MS) continue;
        if (!best || p.at > best.p.at) best = { root, p };
      }
    }
    if (!best) return undefined;
    const q = this.pending.get(best.root)!;
    const idx = q.indexOf(best.p);
    if (idx >= 0) q.splice(idx, 1);
    const link = { root: best.root, role: best.p.role, agent: best.p.agent || childId };
    this.children.set(childId, link);
    if (this.children.size > CURSOR_MAX) this.children.delete(this.children.keys().next().value!);
    return link;
  }
}

const defaultCursor = new CursorState();

const KIRO_MAX = 500;
const KIRO_ORPHAN_MS = 15 * 60 * 1000;

/** Session id embedded in Kiro `invoke_sub_agent` responses when the job runs in the background. */
export function parseKiroJobSession(response: unknown): string | null {
  if (response == null) return null;
  const s = typeof response === 'string' ? response : JSON.stringify(response);
  const m = s.match(/\b(sess_[a-zA-Z0-9_-]+)\b/);
  if (m) return m[1];
  const j = s.match(/"session_id"\s*:\s*"([^"]+)"/);
  return j?.[1] ?? null;
}

function kiroInvokeDeferred(response: unknown): boolean {
  if (parseKiroJobSession(response)) return true;
  const s = typeof response === 'string' ? response : response != null ? JSON.stringify(response) : '';
  return /\[JOB\s+NOTIFICATION\]/i.test(s);
}

/** Links Kiro background subagent sessions (`sess_*`) back to the coordinator chat that invoked them. */
export class KiroState {
  roots = new Set<string>();
  rootProject = new Map<string, string>();
  children = new Map<string, { root: string; role: string | null; agent: string }>();
  pending = new Map<string, { role: string | null; agent: string; at: number }[]>();

  notePrompt(id: string, project: string | null) {
    this.roots.add(id);
    if (project) this.rootProject.set(id, project);
    if (this.roots.size > KIRO_MAX) {
      const drop = this.roots.values().next().value!;
      this.roots.delete(drop);
      this.rootProject.delete(drop);
      this.pending.delete(drop);
    }
  }

  noteSubagentStart(root: string, role: string | null, agent: string) {
    const q = this.pending.get(root) ?? [];
    q.push({ role, agent, at: Date.now() });
    this.pending.set(root, q);
  }

  linkChild(childId: string, root: string, role: string | null, agent: string) {
    const link = { root, role, agent: agent || childId };
    this.children.set(childId, link);
    if (this.children.size > KIRO_MAX) this.children.delete(this.children.keys().next().value!);
    const q = this.pending.get(root);
    if (!q?.length) return;
    let i = agent ? q.findIndex((p) => p.agent === agent) : -1;
    if (i === -1 && role) i = q.findIndex((p) => p.role === role);
    if (i === -1) i = 0;
    if (i >= 0) q.splice(i, 1);
  }

  dropChild(childId: string) {
    return this.children.get(childId);
  }

  claimOrphan(childId: string, project: string | null): { root: string; role: string | null; agent: string } | undefined {
    if (this.roots.has(childId)) return undefined;
    const known = this.children.get(childId);
    if (known) return known;
    const now = Date.now();
    let best: { root: string; p: { role: string | null; agent: string; at: number } } | null = null;
    for (const [root, q] of this.pending) {
      const rp = this.rootProject.get(root);
      if (project && rp && rp !== project) continue;
      for (const p of q) {
        if (now - p.at > KIRO_ORPHAN_MS) continue;
        if (!best || p.at > best.p.at) best = { root, p };
      }
    }
    if (!best) return undefined;
    const link = { root: best.root, role: best.p.role, agent: best.p.agent || childId };
    this.children.set(childId, link);
    if (this.children.size > KIRO_MAX) this.children.delete(this.children.keys().next().value!);
    const q = this.pending.get(best.root)!;
    const idx = q.indexOf(best.p);
    if (idx >= 0) q.splice(idx, 1);
    return link;
  }
}

const defaultKiro = new KiroState();

function cursor(env: HookEnvelope, d: any, state: CursorState): CrewEvent {
  const e = base(env, 'cursor', d);
  e.project = (Array.isArray(d.workspace_roots) && d.workspace_roots[0]) || d.cwd || env.cwd || null;
  const own = d.conversation_id ?? d.session_id ?? null;
  let session = own;
  const model = d.model_id || d.model;
  if (typeof model === 'string' && model) e.model = model;
  // No Cursor payload seen so far names the subagent instance: use it only when one does.
  const agentId = d.subagent_id ?? d.agent_id;
  if (typeof agentId === 'string' && agentId) e.agent = agentId;

  if (own && d.hook_event_name === 'beforeSubmitPrompt') state.notePrompt(own, e.project);
  if (own && d.hook_event_name === 'subagentStart') {
    state.noteSubagentStart(own, d.subagent_type || null, (typeof agentId === 'string' && agentId) || String(d.tool_call_id ?? ''));
  }
  if (own && d.hook_event_name === 'subagentStop') state.onSubagentStop(own, d.subagent_type || null, e.agent);

  if (own) {
    let link = state.children.get(own);
    if (!link && !state.roots.has(own)) link = state.claimOrphan(own, e.project);
    if (link) {
      session = link.root;
      if (!e.agent) e.agent = own;
      if (link.role && !e.role) e.role = link.role;
    }
  }
  e.session = session;

  switch (d.hook_event_name) {
    case 'sessionStart':
      e.kind = 'session.start';
      e.title = 'Session started';
      break;
    case 'sessionEnd':
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    case 'beforeSubmitPrompt':
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    case 'postToolUse':
    case 'postToolUseFailure': {
      const t = describeTool(d.tool_name, d.tool_input);
      e.kind = d.hook_event_name === 'postToolUseFailure' ? 'tool.error' : 'tool';
      e.tool = d.tool_name;
      e.title = t.title;
      e.file = t.file;
      e.ok = e.kind === 'tool';
      if (d.error || d.error_message) e.detail = clip(d.error ?? d.error_message, 1200);
      break;
    }
    case 'afterFileEdit':
      e.kind = 'file.edit';
      e.tool = 'Edit';
      e.file = d.file_path;
      e.title = `Edit ${clip(d.file_path, 160)}`;
      break;
    case 'subagentStart':
      e.kind = 'subagent.start';
      e.role = d.subagent_type || e.role;
      e.title = `${d.subagent_type || 'subagent'} started`;
      if (d.task) e.detail = clipText(d.task, 2000);
      if (typeof d.subagent_model === 'string' && d.subagent_model) e.model = d.subagent_model;
      break;
    case 'subagentStop':
      e.kind = 'subagent.stop';
      e.role = d.subagent_type || e.role;
      e.title = `${d.subagent_type || 'subagent'} ${d.status || 'finished'}`;
      reply(e, d.summary);
      break;
    case 'afterAgentResponse':
      e.kind = 'response';
      e.title = clip(d.text, 200);
      e.detail = clipText(d.text, 4000);
      if ([d.input_tokens, d.output_tokens].some((n) => typeof n === 'number'))
        e.tokens = { input: d.input_tokens ?? 0, output: d.output_tokens ?? 0, cacheRead: d.cache_read_tokens ?? 0, cacheWrite: d.cache_write_tokens ?? 0, turns: 1 };
      break;
    case 'stop':
      e.kind = 'stop';
      e.title = `Turn ${d.status || 'finished'}`;
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}

/** Kiro's subagent tool call id, when its payload has one: pairs the subagent's start and stop. */
function kiroAgentId(e: CrewEvent, d: any) {
  const id = d.tool_use_id ?? d.toolUseId;
  if (typeof id === 'string' && id) e.agent = id;
}

function kiro(env: HookEnvelope, d: any, state: KiroState): CrewEvent {
  const e = base(env, 'kiro', d);
  e.project = d.cwd || env.cwd || null;
  const own = d.session_id ?? null;
  let session = own;
  const model = d.model_id || d.modelId || d.model;
  if (typeof model === 'string' && model) e.model = model;

  if (own && d.hook_event_name === 'UserPromptSubmit') state.notePrompt(own, e.project);

  let link: { root: string; role: string | null; agent: string } | undefined;
  if (own) {
    link = state.children.get(own);
    if (!link && !state.roots.has(own)) link = state.claimOrphan(own, e.project);
    if (link && own !== link.root) {
      session = link.root;
      if (!e.role) e.role = link.role;
      if (!e.agent) e.agent = link.agent === own ? undefined : link.agent;
    }
  }
  e.session = session;

  switch (d.hook_event_name) {
    case 'SessionStart':
      e.kind = 'session.start';
      e.title = 'Session started';
      break;
    case 'SessionEnd': {
      const child = own ? state.dropChild(own) : undefined;
      if (child && own && own !== child.root) {
        e.session = child.root;
        e.kind = 'subagent.stop';
        e.role = child.role;
        e.agent = child.agent;
        e.title = `${child.role || 'subagent'} finished`;
        break;
      }
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    }
    case 'UserPromptSubmit': {
      const text = String(d.prompt ?? '');
      if (/\[JOB\s+NOTIFICATION\]/i.test(text)) {
        e.kind = 'other';
        e.title = 'Job notification';
        break;
      }
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    }
    case 'PreToolUse': {
      // Only subagents matter before they run (the hook forwards nothing else): the start.
      const agent = kiroSubagent(d.tool_name, d.tool_input);
      e.tool = d.tool_name;
      if (!agent) {
        e.title = 'PreToolUse';
        break;
      }
      e.kind = 'subagent.start';
      e.role = agent;
      e.title = `${agent} started`;
      kiroAgentId(e, d);
      if (own) state.noteSubagentStart(own, agent, e.agent || String(d.tool_use_id ?? d.toolUseId ?? agent));
      const i = d.tool_input && typeof d.tool_input === 'object' ? d.tool_input : {};
      const task = i.prompt ?? i.task ?? i.query ?? i.instructions;
      if (task) e.detail = clipText(task, 2000);
      break;
    }
    case 'PostToolUse': {
      const agent = kiroSubagent(d.tool_name, d.tool_input);
      if (agent) {
        const raw = d.tool_response ?? d.tool_output ?? d.result ?? d.output;
        kiroAgentId(e, d);
        e.tool = d.tool_name;
        e.role = agent;
        const childId = parseKiroJobSession(raw);
        const toolAgent = e.agent || String(d.tool_use_id ?? d.toolUseId ?? agent);
        if (own && childId) state.linkChild(childId, own, agent, toolAgent);
        if (kiroInvokeDeferred(raw)) {
          e.kind = 'tool';
          e.title = `${agent} running in background`;
          if (raw) e.detail = clipText(raw, 800);
          e.ok = true;
          break;
        }
        e.kind = 'subagent.stop';
        e.title = `${agent} finished`;
        reply(e, raw);
        break;
      }
      const t = describeTool(d.tool_name, d.tool_input);
      e.kind = EDIT_TOOLS.has(d.tool_name) ? 'file.edit' : 'tool';
      e.tool = d.tool_name;
      e.title = t.title;
      e.file = t.file;
      e.ok = true;
      break;
    }
    case 'PostFileSave':
    case 'PostFileCreate':
      e.kind = 'file.edit';
      e.file = d.file_path;
      e.title = `${d.hook_event_name === 'PostFileCreate' ? 'Create' : 'Save'} ${clip(d.file_path, 160)}`;
      break;
    case 'PreTaskExec':
      e.kind = 'task.start';
      e.title = `Task started: ${clip(d.task_name, 160)}`;
      if (d.spec_name) e.detail = `Spec: ${d.spec_name}`;
      break;
    case 'PostTaskExec':
      e.kind = 'task';
      e.ok = d.task_success !== false;
      e.title = `Task ${d.task_success === false ? 'failed' : 'done'}: ${clip(d.task_name, 160)}`;
      if (d.spec_name) e.detail = `Spec: ${d.spec_name}`;
      break;
    case 'Stop':
      e.kind = 'stop';
      e.title = 'Turn finished';
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}

/** The files an `apply_patch` touches: the `*** Add File:`, `*** Update File:` and `*** Delete File:` lines of the patch text. */
export function patchFiles(patch: unknown): string[] {
  const text = typeof patch === 'string' ? patch : '';
  const out: string[] = [];
  for (const m of text.matchAll(/^\*\*\* (?:Add|Update|Delete) File:[ \t]*(.+?)[ \t]*\r?$/gm)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}
function codex(env: HookEnvelope, d: any): CrewEvent {
  const e = base(env, 'codex', d);
  e.project = d.cwd || env.cwd || null;
  e.session = d.session_id ?? null;
  if (typeof d.model === 'string' && d.model) e.model = d.model;
  // Everything a subagent does carries its agent type (the custom agent's name): that is the role, no guessing.
  const agent = typeof d.agent_type === 'string' && d.agent_type ? d.agent_type : null;
  if (agent && d.agent_id) e.role = agent;
  if (typeof d.agent_id === 'string' && d.agent_id) e.agent = d.agent_id;
  switch (d.hook_event_name) {
    case 'SessionStart':
      e.kind = 'session.start';
      e.title = `Session started${d.source ? ` (${d.source})` : ''}`;
      break;
    case 'SessionEnd':
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    case 'UserPromptSubmit':
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    case 'PostToolUse': {
      const name = typeof d.tool_name === 'string' ? d.tool_name : 'tool';
      e.tool = name;
      e.ok = true;
      if (name === 'apply_patch') {
        const input = d.tool_input;
        const files = patchFiles(typeof input === 'string' ? input : (input?.command ?? input?.patch ?? input?.input));
        e.kind = 'file.edit';
        e.file = files[0];
        e.title = files.length ? `apply_patch ${clip(files.join(', '), 160)}` : 'apply_patch';
        break;
      }
      const t = describeTool(name, d.tool_input);
      e.kind = EDIT_TOOLS.has(name) ? 'file.edit' : 'tool';
      e.title = t.title;
      e.file = t.file;
      // Delegation tools (collaborationspawn_agent…) are ordinary tool events; show who gets the work.
      const i = d.tool_input && typeof d.tool_input === 'object' ? d.tool_input : {};
      if (/^collaboration/.test(name) && typeof i.agent_type === 'string') e.title = `${name} → ${i.agent_type}${i.task_name ? `: ${clip(i.task_name, 100)}` : ''}`;
      break;
    }
    case 'PermissionRequest': {
      const name = typeof d.tool_name === 'string' ? d.tool_name : 'tool';
      e.kind = 'waiting';
      e.tool = name;
      const why = d.tool_input && typeof d.tool_input === 'object' && typeof d.tool_input.description === 'string' ? d.tool_input.description : '';
      e.title = `Waiting for approval: ${why ? clip(why, 160) : describeTool(name, d.tool_input).title}`;
      break;
    }
    case 'SubagentStart':
      e.kind = 'subagent.start';
      e.role = agent || e.role;
      e.title = `${agent || 'subagent'} started`;
      break;
    case 'SubagentStop':
      e.kind = 'subagent.stop';
      e.role = agent || e.role;
      e.title = `${agent || 'subagent'} finished`;
      reply(e, d.last_assistant_message);
      break;
    case 'Stop':
      e.kind = 'stop';
      e.title = 'Turn finished';
      if (d.last_assistant_message) e.detail = clipText(d.last_assistant_message, 2000);
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}
// ---------- Antigravity ----------
interface AgyRoot {
  /** The prompt last reported (lastUserInput repeats on every invocation of a conversation). */
  prompt: string;
  /** The root went fully idle: the same text again is a new prompt. */
  idle: boolean;
  /** Roles of subagents created (by invoke_subagent) whose conversation has not started yet. */
  pending: { role: string | null; task?: string }[];
}
interface AgyChild {
  root: string;
  role: string | null;
  task?: string;
  /** The last message it sent to the root: its final reply. */
  message?: string;
}
const AGY_MAX = 500;
/**
 * What Antigravity's hooks need remembered between events. Subagents are separate conversations whose
 * hooks fire with their own id: this joins them to the root conversation (the session) and knows their role.
 */
export class AgyState {
  roots = new Map<string, AgyRoot>();
  children = new Map<string, AgyChild>();
  root(id: string): AgyRoot {
    let r = this.roots.get(id);
    if (!r) {
      r = { prompt: '', idle: false, pending: [] };
      this.roots.set(id, r);
      if (this.roots.size > AGY_MAX) this.roots.delete(this.roots.keys().next().value!);
    }
    return r;
  }
  child(id: string, init?: AgyChild): AgyChild | undefined {
    if (init) {
      this.children.set(id, init);
      if (this.children.size > AGY_MAX) this.children.delete(this.children.keys().next().value!);
    }
    return this.children.get(id);
  }
}
const defaultAgy = new AgyState();
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const AGY_EDIT = /(^|_)(write|edit|replace|apply|patch|create|delete|move|rename)(_|$)/i;
function agyFile(a: any): string | undefined {
  for (const k of ['Path', 'TargetFile', 'File', 'AbsolutePath', 'FilePath', 'file_path', 'path', 'target_file']) if (typeof a?.[k] === 'string' && a[k]) return a[k];
  return undefined;
}
function agyTitle(name: string, a: any): { title: string; file?: string } {
  const file = agyFile(a);
  const cmd = a?.CommandLine ?? a?.Command ?? a?.command;
  if (typeof cmd === 'string' && cmd && /command|shell|bash|terminal/i.test(name)) return { title: clip(cmd, 160) };
  if (file) return { title: `${name} ${clip(file, 160)}`, file };
  return describeTool(name, a);
}
function antigravity(env: HookEnvelope, d: any, state: AgyState): CrewEvent {
  const e = base(env, 'antigravity', d);
  const own = str(d.conversationId);
  const root = str(d.rootConversationId) || own;
  const isChild = !!own && own !== root;
  e.project = (Array.isArray(d.workspacePaths) && d.workspacePaths.find((p: unknown) => typeof p === 'string' && p)) || str(d.cwd) || env.cwd || null;
  // One session per root conversation: the subagents' events join it.
  e.session = root || null;
  if (str(d.modelName)) e.model = d.modelName;
  // A subagent is its own conversation: that id is the instance.
  if (isChild) e.agent = own;
  const child = isChild ? state.child(own) : undefined;
  if (child?.role) e.role = child.role;
  const rootState = root ? state.root(root) : null;
  switch (d.hookEventName) {
    case 'SessionStart':
      if (!isChild) {
        e.kind = 'session.start';
        e.title = 'Session started';
        break;
      }
      {
        // The first thing a subagent does is start: it is the role's start. A conversation devcrew never saw created takes the next pending role.
        const known = child ?? state.child(own, { root, ...(rootState?.pending.shift() ?? { role: null }) });
        e.kind = 'subagent.start';
        e.role = known?.role ?? null;
        e.title = `${known?.role || 'subagent'} started`;
        if (known?.task) e.detail = known.task;
      }
      break;
    case 'PreInvocation': {
      const text = str(d.lastUserInput).trim();
      if (isChild || !rootState || !text || (text === rootState.prompt && !rootState.idle)) {
        e.title = 'PreInvocation';
        break;
      }
      rootState.prompt = text;
      rootState.idle = false;
      e.kind = 'prompt';
      e.title = clip(text, 200);
      e.detail = clipText(text, 4000);
      break;
    }
    case 'PostToolUse': {
      const call = d.toolCall && typeof d.toolCall === 'object' ? d.toolCall : {};
      const name = str(call.name) || 'tool';
      const a = call.args && typeof call.args === 'object' ? call.args : {};
      const t = agyTitle(name, a);
      e.tool = name;
      e.title = t.title;
      e.file = t.file;
      e.ok = true;
      const failed = typeof d.error === 'string' ? d.error.trim() : d.error ? JSON.stringify(d.error) : '';
      if (name === 'invoke_subagent') {
        // Who was created: the conversation ids in the result, paired in order with the roles asked for.
        const asked: { role: string | null; task?: string }[] = (Array.isArray(a.Subagents) ? a.Subagents : [a])
          .filter((x: unknown) => x && typeof x === 'object')
          .map((x: any) => ({ role: str(x.TypeName ?? x.typeName ?? x.Type) || null, task: str(x.Prompt) ? clipText(x.Prompt, 2000) : undefined }));
        const ids = [...str(d.result).matchAll(/"conversationId"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
        if (!failed) {
          if (ids.length) ids.forEach((id, i) => state.child(id, { root, ...(asked[i] ?? asked[0] ?? { role: null }) }));
          else if (rootState && asked.length) rootState.pending.push(...asked);
        }
        const who = [...new Set(asked.map((x) => x.role).filter(Boolean))].join(', ');
        e.title = `invoke_subagent${who ? ` → ${who}` : ''}${asked[0]?.task ? `: ${clip(asked[0].task, 100)}` : ''}`;
      } else if (name === 'send_message' && child && str(a.Recipient) === root && str(a.Message)) {
        child.message = str(a.Message);
        e.title = `send_message: ${clip(a.Message, 140)}`;
      }
      if (failed) {
        e.kind = 'tool.error';
        e.ok = false;
        e.detail = clip(failed, 1200);
      } else e.kind = t.file && AGY_EDIT.test(name) ? 'file.edit' : 'tool';
      break;
    }
    case 'Stop': {
      if (d.fullyIdle !== true) {
        e.title = 'Stop';
        break;
      }
      if (isChild) {
        e.kind = 'subagent.stop';
        e.title = `${child?.role || 'subagent'} finished`;
        reply(e, child?.message);
      } else {
        if (rootState) rootState.idle = true;
        e.kind = 'stop';
        e.title = 'Turn finished';
      }
      break;
    }
    default:
      e.title = String(d.hookEventName ?? 'event');
  }
  return e;
}
/** Card ids like C-001 mentioned anywhere in a hook payload. */
export function cardRefs(d: any): string[] {
  const parts = [d.prompt, d.task, d.summary, d.last_assistant_message, d.text, d.tool_input, d.tool_response, d.tool_output, d.lastUserInput, d.toolCall?.args];
  const text = parts.map((p) => (typeof p === 'string' ? p : p == null ? '' : JSON.stringify(p))).join(' ');
  return [...new Set([...text.matchAll(/\bC-(\d{3,})\b/gi)].map((m) => `C-${m[1]}`))];
}

/** Shows paths inside the project relative to it, which is how people read them. */
export function relativize(e: CrewEvent, ctx: PathCtx = hostCtx()): CrewEvent {
  if (!e.project) return e;
  if (e.file) e.file = relativeTo(e.project, e.file, ctx) ?? e.file;
  const sep = /^[A-Za-z]:|^\\\\/.test(e.project) ? '\\' : '/';
  const own = e.project.endsWith(sep) ? e.project : e.project + sep;
  // The project's path as tool output may spell it (Windows form of a WSL project, and the reverse).
  for (const prefix of [own, ...foreignPrefixes(e.project, ctx)]) if (e.title.includes(prefix)) e.title = e.title.split(prefix).join('');
  return e;
}
export function normalize(env: HookEnvelope, agy: AgyState = defaultAgy, cursorState: CursorState = defaultCursor, kiroState: KiroState = defaultKiro): CrewEvent {
  const d = env.data && typeof env.data === 'object' ? env.data : {};
  let e: CrewEvent;
  if (env.tool === 'claude') e = claude(env, d);
  else if (env.tool === 'cursor') e = cursor(env, d, cursorState);
  else if (env.tool === 'kiro') e = kiro(env, d, kiroState);
  else if (env.tool === 'codex') e = codex(env, d);
  else if (env.tool === 'antigravity') e = antigravity(env, d, agy);
  else {
    e = base(env, 'claude', d);
    e.source = 'devcrew';
    e.title = String(d.hook_event_name ?? 'event');
    e.project = env.cwd ?? null;
  }
  const refs = cardRefs(d);
  if (refs.length) e.refs = refs;
  return e;
}
