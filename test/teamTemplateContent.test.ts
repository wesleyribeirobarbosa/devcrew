import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listTeamTemplates } from '../src/teamTemplates.js';

const ROOT = join(import.meta.dirname, '..', 'templates', 'teams');

describe('team template content', () => {
  it('ships non-stub TEAM.md and role prompts for official templates', () => {
    for (const tm of listTeamTemplates()) {
      const dir = join(ROOT, tm.id);
      const teamMd = readFileSync(join(dir, 'TEAM.md'), 'utf8');
      expect(teamMd.length, `${tm.id} TEAM.md`).toBeGreaterThan(800);
      expect(teamMd).toContain('## Board');
      const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
      for (const roleId of meta.benchmarkRoles as string[]) {
        const raw = readFileSync(join(dir, 'roles', `${roleId}.md`), 'utf8');
        const body = raw.replace(/^---[\s\S]*?---\s*/, '');
        expect(body.length, `${tm.id}/${roleId}`).toBeGreaterThan(150);
      }
    }
  });

  it('lists five official team folders', () => {
    const ids = readdirSync(ROOT).filter((n) => !n.startsWith('.'));
    expect(ids.sort()).toEqual(
      ['data-ml', 'game-development', 'platform-sre', 'product-design', 'software-delivery'].sort(),
    );
  });
});