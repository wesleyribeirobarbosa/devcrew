import { describe, expect, it } from 'vitest';
import { clipText, CursorState, KiroState, describeTool, normalize, relativize } from '../src/server/normalize.js';

describe('normalize', () => {
  it('reads Claude Code tool calls inside a subagent', () => {
    const e = normalize({
      tool: 'claude',
      projectDir: '/p',
      data: { hook_event_name: 'PostToolUse', session_id: 's', agent_id: 'a', agent_type: 'dev', tool_name: 'Edit', tool_input: { file_path: '/p/src/a.js' } },
    });
    expect(e).toMatchObject({ source: 'claude', kind: 'file.edit', role: 'dev', session: 's', project: '/p', tool: 'Edit' });
    expect(relativize(e)).toMatchObject({ file: 'src/a.js', title: 'Edit src/a.js' });
  });

  it('reads Claude Code failures and subagents', () => {
    expect(normalize({ tool: 'claude', data: { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'boom' } })).toMatchObject({
      kind: 'tool.error',
      title: 'npm test',
      detail: 'boom',
      ok: false,
    });
    expect(normalize({ tool: 'claude', data: { hook_event_name: 'SubagentStart', agent_id: 'x', agent_type: 'qa' } })).toMatchObject({ kind: 'subagent.start', role: 'qa' });
  });

  it('reads Cursor events', () => {
    const base = { conversation_id: 'c', workspace_roots: ['/w'] };
    expect(normalize({ tool: 'cursor', data: { ...base, hook_event_name: 'beforeSubmitPrompt', prompt: 'hi' } })).toMatchObject({ kind: 'prompt', session: 'c', project: '/w', title: 'hi' });
    expect(normalize({ tool: 'cursor', data: { ...base, hook_event_name: 'subagentStop', subagent_type: 'po', status: 'completed', summary: 'ok' } })).toMatchObject({
      kind: 'subagent.stop',
      role: 'po',
      detail: 'ok',
    });
    expect(normalize({ tool: 'cursor', data: { ...base, hook_event_name: 'afterFileEdit', file_path: '/w/a.ts' } })).toMatchObject({ kind: 'file.edit', file: '/w/a.ts' });
  });

  it('links Kiro background subagent sessions to the coordinator chat', () => {
    const st = new KiroState();
    const k = (data: Record<string, unknown>) => normalize({ tool: 'kiro', data: { cwd: '/p', ...data } }, undefined, new CursorState(), st);
    k({ hook_event_name: 'UserPromptSubmit', session_id: 'coord', prompt: 'build' });
    k({ hook_event_name: 'PreToolUse', session_id: 'coord', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' }, tool_use_id: 't1' });
    expect(k({ hook_event_name: 'PostToolUse', session_id: 'coord', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' }, tool_response: 'ok sess_child_1', tool_use_id: 't1' })).toMatchObject({
      kind: 'tool',
      session: 'coord',
    });
    expect(k({ hook_event_name: 'PostToolUse', session_id: 'sess_child_1', tool_name: 'fs_write', tool_input: { path: '/p/x.js' } })).toMatchObject({
      kind: 'file.edit',
      session: 'coord',
      role: 'dev',
    });
    expect(k({ hook_event_name: 'SessionEnd', session_id: 'sess_child_1', reason: 'complete' })).toMatchObject({
      kind: 'subagent.stop',
      session: 'coord',
      role: 'dev',
    });
  });

  it('joins Cursor subagent file edits to the parent conversation', () => {
    const st = new CursorState();
    const base = { workspace_roots: ['/w'] };
    normalize({ tool: 'cursor', data: { ...base, conversation_id: 'parent', hook_event_name: 'beforeSubmitPrompt', prompt: 'fix' } }, undefined, st);
    normalize({ tool: 'cursor', data: { ...base, conversation_id: 'parent', hook_event_name: 'subagentStart', subagent_type: 'dev', subagent_id: 'tool_1' } }, undefined, st);
    expect(
      normalize({ tool: 'cursor', data: { ...base, conversation_id: 'child', hook_event_name: 'afterFileEdit', file_path: '/w/a.ts' } }, undefined, st),
    ).toMatchObject({ kind: 'file.edit', session: 'parent', role: 'dev', agent: 'child' });
  });

  it('reads Kiro events', () => {
    expect(normalize({ tool: 'kiro', data: { hook_event_name: 'PostTaskExec', session_id: 'k', cwd: '/k', task_name: 'Build', task_success: false } })).toMatchObject({
      kind: 'task',
      ok: false,
      project: '/k',
      title: 'Task failed: Build',
    });
    expect(normalize({ tool: 'kiro', data: { hook_event_name: 'PostFileSave', file_path: '/k/x.md' } })).toMatchObject({ kind: 'file.edit' });
  });

  it('keeps the role the hook was started with', () => {
    expect(normalize({ tool: 'claude', role: 'qa', data: { hook_event_name: 'Stop' } })).toMatchObject({ role: 'qa', kind: 'stop' });
  });

  it('summarises tool inputs', () => {
    expect(describeTool('Bash', { command: 'ls   -la' }).title).toBe('ls -la');
    expect(describeTool('Grep', { pattern: 'foo' }).title).toBe('Grep foo');
    expect(describeTool('Task', { subagent_type: 'qa', description: 'verify' }).title).toBe('Task → qa: verify');
    expect(describeTool('Mystery', {}).title).toBe('Mystery');
  });
  it('reads the verdict from the whole reply and keeps its end when the detail is clipped', () => {
    const long = `${'Checked every criterion. '.repeat(120)}\nVERDICT: pass`;
    expect(long.length).toBeGreaterThan(2000);
    const events = [
      normalize({ tool: 'claude', data: { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'q', agent_type: 'qa', last_assistant_message: long } }),
      normalize({ tool: 'cursor', data: { hook_event_name: 'subagentStop', conversation_id: 'c', subagent_type: 'qa', summary: long } }),
      normalize({ tool: 'kiro', data: { hook_event_name: 'PostToolUse', session_id: 'k', tool_name: 'invoke_sub_agent', tool_input: { name: 'qa' }, tool_response: long } }),
    ];
    for (const e of events) {
      expect(e).toMatchObject({ kind: 'subagent.stop', role: 'qa', verdict: 'pass' });
      expect(e.detail!.length).toBeLessThanOrEqual(2000);
      expect(e.detail).toMatch(/^Checked every criterion/);
      expect(e.detail).toMatch(/…\n[\s\S]*VERDICT: pass$/);
    }
    expect(clipText('short', 2000)).toBe('short');
    expect(clipText('a'.repeat(500), 100)).toHaveLength(100);
  });
  it('reads a Kiro subagent start from PreToolUse, and nothing from other tools', () => {
    expect(normalize({ tool: 'kiro', data: { hook_event_name: 'PreToolUse', session_id: 'k', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev', prompt: 'Fix C-004' } } })).toMatchObject({
      kind: 'subagent.start',
      role: 'dev',
      detail: 'Fix C-004',
      refs: ['C-004'],
    });
    expect(normalize({ tool: 'kiro', data: { hook_event_name: 'PreToolUse', session_id: 'k', tool_name: 'fs_write', tool_input: { path: '/k/a' } } }).kind).toBe('other');
  });
  it('names the subagent instance only when the editor gives an id', () => {
    const n = (tool: string, data: any) => normalize({ tool, data });
    expect(n('claude', { hook_event_name: 'SubagentStart', session_id: 's', agent_id: 'a1', agent_type: 'dev' }).agent).toBe('a1');
    expect(n('claude', { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Read', tool_input: {} }).agent).toBeUndefined();
    expect(n('cursor', { hook_event_name: 'subagentStart', conversation_id: 'c', subagent_type: 'qa' }).agent).toBeUndefined();
    expect(n('cursor', { hook_event_name: 'subagentStart', conversation_id: 'c', subagent_type: 'qa', subagent_id: 'x' }).agent).toBe('x');
    expect(n('kiro', { hook_event_name: 'PreToolUse', session_id: 'k', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } }).agent).toBeUndefined();
    expect(n('kiro', { hook_event_name: 'PostToolUse', session_id: 'k', tool_use_id: 't1', tool_name: 'invoke_sub_agent', tool_input: { name: 'dev' } })).toMatchObject({ kind: 'subagent.stop', agent: 't1' });
    expect(n('kiro', { hook_event_name: 'PostToolUse', session_id: 'k', tool_use_id: 't2', tool_name: 'Read', tool_input: {} }).agent).toBeUndefined();
    expect(n('codex', { hook_event_name: 'SubagentStop', session_id: 'x', agent_id: 'cx', agent_type: 'dev' }).agent).toBe('cx');
  });
});

