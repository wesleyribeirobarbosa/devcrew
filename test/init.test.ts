import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { init, sync } from '../src/init.js';
import { listProjects } from '../src/registry.js';
import { isolateHome, tempDir, writeJson } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const read = (p: string) => readFileSync(p, 'utf8');
const json = (p: string) => JSON.parse(read(p));

describe('init and sync', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('sets up the team for all three editors', () => {
    const p = tempDir();
    init(p, { mcp });
    for (const role of ['po', 'tech-lead', 'dev', 'qa']) {
      expect(existsSync(join(p, '.devcrew/roles', `${role}.md`))).toBe(true);
      for (const dir of ['.claude/agents', '.cursor/agents', '.kiro/agents']) expect(existsSync(join(p, dir, `${role}.md`))).toBe(true);
    }
    for (const dir of ['.claude/agents', '.cursor/agents', '.kiro/agents']) expect(existsSync(join(p, dir, 'coordinator.md'))).toBe(false);
    expect(existsSync(join(p, '.devcrew/roles/coordinator.md'))).toBe(true);
    expect(read(join(p, '.claude/agents/qa.md'))).toMatch(/disallowedTools: "Write, Edit, NotebookEdit"/);
    expect(read(join(p, '.cursor/agents/qa.md'))).toMatch(/readonly: true/);
    expect(read(join(p, '.kiro/agents/dev.md'))).toMatch(/tools: \["read", "write", "shell", "web", "@devcrew"\]/);
    expect(json(join(p, '.mcp.json')).mcpServers.devcrew).toEqual({ type: 'stdio', command: 'devcrew', args: ['mcp'] });
    expect(json(join(p, '.kiro/hooks/devcrew.json')).hooks.map((h: any) => h.trigger)).toContain('PostToolUse');
    expect(json(join(p, '.kiro/hooks/devcrew.json')).hooks.find((h: any) => h.trigger === 'PreToolUse')).toMatchObject({ matcher: 'invoke_sub_agent|invokeSubAgent|subagent_' });
    expect(read(join(p, 'CLAUDE.md'))).toContain('@.devcrew/TEAM.md');
    expect(read(join(p, '.kiro/steering/devcrew.md'))).toMatch(/^---\ninclusion: always/);
    expect(listProjects().map((x) => x.path)).toEqual([p]);
  });

  it('keeps the user’s own hooks, MCP servers and CLAUDE.md, and is idempotent', () => {
    const p = tempDir();
    mkdirSync(join(p, '.claude'), { recursive: true });
    mkdirSync(join(p, '.cursor'), { recursive: true });
    writeJson(join(p, '.claude/settings.json'), {
      permissions: { allow: ['Bash(npm test)'] },
      hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'npm run lint' }] }] },
    });
    writeJson(join(p, '.cursor/hooks.json'), { version: 1, hooks: { stop: [{ command: './notify.sh' }] } });
    writeJson(join(p, '.mcp.json'), { mcpServers: { other: { command: 'x' } } });
    writeFileSync(join(p, 'CLAUDE.md'), '# My project\n\nRules.\n');

    init(p, { mcp });
    const once = {
      settings: read(join(p, '.claude/settings.json')),
      cursor: read(join(p, '.cursor/hooks.json')),
      claudeMd: read(join(p, 'CLAUDE.md')),
    };
    const changes = sync(p, { mcp });
    expect(changes.list.filter((c) => c.result !== 'unchanged')).toEqual([]);
    expect(read(join(p, '.claude/settings.json'))).toBe(once.settings);
    expect(read(join(p, '.cursor/hooks.json'))).toBe(once.cursor);
    expect(read(join(p, 'CLAUDE.md'))).toBe(once.claudeMd);

    const settings = json(join(p, '.claude/settings.json'));
    expect(settings.permissions.allow).toEqual(['Bash(npm test)', 'mcp__devcrew']);
    const post = settings.hooks.PostToolUse.flatMap((g: any) => g.hooks.map((h: any) => h.command));
    expect(post).toContain('npm run lint');
    expect(post.filter((c: string) => c.includes('.devcrew/hook.mjs'))).toHaveLength(1);
    // Cursor hooks live at user level now; the project's own hook stays and devcrew adds none there.
    expect(json(join(p, '.cursor/hooks.json')).hooks.stop.map((h: any) => h.command)).toEqual(['./notify.sh']);
    const userCursor = json(join(process.env.DEVCREW_CURSOR_HOME!, 'hooks.json'));
    expect(userCursor.hooks.stop.filter((h: any) => h.command.includes('hook.mjs'))).toHaveLength(1);
    expect(Object.keys(json(join(p, '.mcp.json')).mcpServers)).toEqual(['other', 'devcrew']);
    expect(once.claudeMd.startsWith('# My project\n\nRules.\n')).toBe(true);
    expect(once.claudeMd.match(/devcrew:start/g)).toHaveLength(1);
  });

  it('does not overwrite agent files it did not create, unless forced', () => {
    const p = tempDir();
    mkdirSync(join(p, '.claude/agents'), { recursive: true });
    writeFileSync(join(p, '.claude/agents/qa.md'), 'my own qa');
    const changes = init(p, { mcp, tools: ['claude'] });
    expect(read(join(p, '.claude/agents/qa.md'))).toBe('my own qa');
    expect(changes.list.find((c) => c.file === '.claude/agents/qa.md')?.result).toBe('skipped');
    expect(existsSync(join(p, '.cursor'))).toBe(false);
    sync(p, { mcp, tools: ['claude'], force: true });
    expect(read(join(p, '.claude/agents/qa.md'))).toContain('generated by devcrew');
  });

  it('uses edited roles on sync', () => {
    const p = tempDir();
    init(p, { mcp });
    const file = join(p, '.devcrew/roles/dev.md');
    writeFileSync(file, read(file).replace('You are a **Developer**', 'You are a **Game Developer**'));
    sync(p, { mcp });
    expect(read(join(p, '.cursor/agents/dev.md'))).toContain('Game Developer');
  });

  it('updates untouched role files, keeps edited ones, and respects deleted ones', () => {
    const p = tempDir();
    init(p, { mcp });
    const state = json(join(p, '.devcrew/templates.json'));
    // Pretend po.md and qa.md came from an older devcrew, and the user edited qa.md afterwards.
    writeFileSync(join(p, '.devcrew/roles/po.md'), 'old po');
    writeFileSync(join(p, '.devcrew/roles/qa.md'), 'my qa');
    const { createHash } = require('node:crypto');
    state['roles/po.md'] = createHash('sha1').update('old po').digest('hex');
    state['roles/qa.md'] = createHash('sha1').update('old qa').digest('hex');
    writeFileSync(join(p, '.devcrew/templates.json'), JSON.stringify(state));
    rmSync(join(p, '.devcrew/roles/coordinator.md'));
    const changes = sync(p, { mcp });
    expect(read(join(p, '.devcrew/roles/po.md'))).toContain('Product Owner');
    expect(read(join(p, '.devcrew/roles/qa.md'))).toBe('my qa');
    expect(existsSync(join(p, '.devcrew/roles/coordinator.md'))).toBe(false);
    expect(changes.list.find((c) => c.file === '.devcrew/roles/qa.md')?.note).toBe('kept your edits');
  });

  it('refuses to sync a folder without .devcrew', () => {
    expect(() => sync(tempDir(), { mcp })).toThrow(/devcrew init/);
  });

  it('never deletes or changes your own files in .claude, .cursor and .kiro', () => {
    const p = tempDir();
    const { readdirSync, statSync } = require('node:fs');
    const mine: Record<string, string> = {
      '.claude/agents/my-agent.md': '# my agent\n',
      '.claude/commands/deploy.md': 'deploy steps\n',
      '.claude/settings.local.json': '{ "x": 1 }\n',
      '.cursor/rules/style.mdc': 'my rule\n',
      '.cursor/agents/reviewer.md': 'mine\n',
      '.kiro/steering/product.md': 'product\n',
      '.kiro/hooks/lint.json': '{"name":"lint"}\n',
      '.kiro/specs/feature/tasks.md': '- [ ] task\n',
      '.kiro/agents/dev.md': 'my own dev agent\n',
    };
    for (const [rel, text] of Object.entries(mine)) {
      mkdirSync(join(p, rel, '..'), { recursive: true });
      writeFileSync(join(p, rel), text);
    }
    writeJson(join(p, '.claude/settings.json'), { permissions: { allow: ['Bash(npm test)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } });
    mkdirSync(join(p, '.kiro/settings'), { recursive: true });
    writeJson(join(p, '.kiro/settings/mcp.json'), { mcpServers: { github: { command: 'gh-mcp' } } });
    writeJson(join(p, '.cursor/mcp.json'), { mcpServers: { db: { command: 'db-mcp' } } });
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n: string) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)).map((f) => `${n}/${f}`) : [n]));
    const before = ['.claude', '.cursor', '.kiro'].flatMap((d) => files(join(p, d)).map((f) => `${d}/${f}`));

    init(p, { mcp });
    sync(p, { mcp });

    for (const [rel, text] of Object.entries(mine)) expect(read(join(p, rel))).toBe(text);
    const after = ['.claude', '.cursor', '.kiro'].flatMap((d) => files(join(p, d)).map((f) => `${d}/${f}`));
    for (const f of before) expect(after).toContain(f);
    const settings = json(join(p, '.claude/settings.json'));
    expect(settings.permissions).toEqual({ allow: ['Bash(npm test)', 'mcp__devcrew'] });
    expect(settings.hooks.Stop.some((g: any) => g.hooks.some((h: any) => h.command === 'say done'))).toBe(true);
    expect(json(join(p, '.kiro/settings/mcp.json')).mcpServers.github).toEqual({ command: 'gh-mcp' });
    expect(json(join(p, '.cursor/mcp.json')).mcpServers.db).toEqual({ command: 'db-mcp' });

    // --force replaces a file of yours that has a devcrew name, and keeps yours next to it.
    sync(p, { mcp, force: true });
    expect(read(join(p, '.kiro/agents/dev.md.bak'))).toBe('my own dev agent\n');
    expect(read(join(p, '.kiro/agents/dev.md'))).toMatch(/generated by devcrew/);
  });
});
