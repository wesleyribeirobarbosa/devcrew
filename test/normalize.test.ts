import { describe, expect, it } from 'vitest';
import { describeTool, normalize, relativize } from '../src/server/normalize.js';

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

  it('reads Kiro events', () => {
    expect(normalize({ tool: 'kiro', data: { hook_event_name: 'PostTaskExec', session_id: 'k', cwd: '/k', task_name: 'Build', task_success: false } })).toMatchObject({
      kind: 'task',
      ok: false,
      project: '/k',
      title: 'Task failed: Build',
    });
    expect(normalize({ tool: 'kiro', data: { hook_event_name: 'PostFileSave', file_path: '/k/x.md' } })).toMatchObject({ kind: 'file.edit' });
  });

  it('keeps the role and run the hook was started with', () => {
    expect(normalize({ tool: 'claude', role: 'qa', run: 'r1', data: { hook_event_name: 'Stop' } })).toMatchObject({ role: 'qa', run: 'r1', kind: 'stop' });
  });

  it('summarises tool inputs', () => {
    expect(describeTool('Bash', { command: 'ls   -la' }).title).toBe('ls -la');
    expect(describeTool('Grep', { pattern: 'foo' }).title).toBe('Grep foo');
    expect(describeTool('Task', { subagent_type: 'qa', description: 'verify' }).title).toBe('Task → qa: verify');
    expect(describeTool('Mystery', {}).title).toBe('Mystery');
  });
});
