import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { init, sync } from '../src/init.js';
import { defaultRoles, parseRole } from '../src/roles.js';
import { isolateHome, tempDir } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const read = (p: string) => readFileSync(p, 'utf8');
const md = (level?: string) => `---\nid: x\n${level ? `model_level: ${level}\n` : ''}---\nBody`;

describe('model level', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('parses a valid level, ignores an invalid one and a missing one', () => {
    expect(parseRole(md('strong'), 'x').modelLevel).toBe('strong');
    expect(parseRole(md('light'), 'x').modelLevel).toBe('light');
    expect(parseRole(md('gigantic'), 'x').modelLevel).toBeUndefined();
    const missing = parseRole(md(), 'x');
    expect(missing.modelLevel).toBeUndefined();
    expect(missing.id).toBe('x');
  });

  it('templates recommend the expected levels', () => {
    const levels = Object.fromEntries(defaultRoles().map((r) => [r.id, r.modelLevel]));
    expect(levels).toEqual({ po: 'balanced', 'tech-lead': 'strong', designer: 'strong', dev: 'balanced', security: 'strong', qa: 'balanced', coordinator: undefined });
    for (const r of defaultRoles()) {
      // The fallback rule lives once in TEAM.md; each role only names its level in one line.
      expect(r.prompt).toContain('## Model level');
      expect(r.prompt).toContain('Fallback rules: see TEAM.md');
      expect(r.prompt).not.toContain('go ahead anyway');
      if (r.modelLevel) expect(r.prompt).toContain(`Recommended model: ${r.modelLevel}`);
      expect(r.prompt).toMatch(r.id === 'coordinator' ? /^/ : /Max 8 lines/);
    }
    expect(defaultRoles().find((r) => r.id === 'qa')!.prompt).toContain('strong only for an ambiguous bug, a release or a sensitive area');
    expect(defaultRoles().find((r) => r.id === 'qa')!.prompt).toContain('`VERDICT: pass` or `VERDICT: fail`');
  });

  it('TEAM.md has the column and the rule', () => {
    const team = read(join(__dirname, '../templates/TEAM.md'));
    expect(team).toContain('| Model level |');
    expect(team).toContain('## Choosing models');
    expect(team).toContain('`strong` → `balanced` → `light` → omit the model parameter');
    expect(team).toContain('never cancel or skip the role for model reasons');
    expect(team).toContain('Never wait for an answer and never refuse to run a role because of its model');
    expect(team).toContain('pass the card id');
    expect(team).toContain('at most 8 lines');
    expect(Buffer.byteLength(team)).toBeLessThan(4600);
  });

  it('generated agent files carry no model_level and keep model: inherit', () => {
    const p = tempDir();
    init(p, { mcp });
    for (const dir of ['.claude/agents', '.cursor/agents', '.kiro/agents']) {
      for (const f of readdirSync(join(p, dir))) {
        const text = read(join(p, dir, f));
        expect(text).not.toContain('model_level');
        for (const m of text.matchAll(/^model:.*$/gm)) expect(m[0]).toBe('model: inherit');
      }
    }
  });

  it('sync keeps an edited role and updates an untouched one', () => {
    const p = tempDir();
    init(p, { mcp });
    const edited = join(p, '.devcrew/roles/qa.md');
    writeFileSync(edited, read(edited) + '\nMy own rule.\n');
    sync(p, { mcp });
    expect(read(edited)).toContain('My own rule.');
    expect(read(join(p, '.devcrew/roles/dev.md'))).toContain('model_level: balanced');
  });
});
