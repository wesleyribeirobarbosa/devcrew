import { describe, expect, it } from 'vitest';
import { parseFrontmatter, stringifyFrontmatter } from '../src/frontmatter.js';
import { defaultRoles, parseRole } from '../src/roles.js';

describe('frontmatter', () => {
  it('reads strings, booleans, numbers and inline arrays', () => {
    const { data, body } = parseFrontmatter('---\nname: qa\ncolor: "#b6ff3b"\nreadonly: true\nn: 3\ntools: ["read", "shell"]\n---\nBody here\n');
    expect(data).toEqual({ name: 'qa', color: '#b6ff3b', readonly: true, n: 3, tools: ['read', 'shell'] });
    expect(body).toBe('Body here\n');
  });

  it('round-trips values that need quoting', () => {
    const text = stringifyFrontmatter({ description: 'Use it: carefully', on: true, list: ['a', 'b'], word: 'true' }, 'x');
    const { data } = parseFrontmatter(text);
    expect(data).toEqual({ description: 'Use it: carefully', on: true, list: ['a', 'b'], word: 'true' });
  });

  it('returns the whole text as body when there is no front matter', () => {
    expect(parseFrontmatter('just text').body).toBe('just text');
  });
});

describe('roles', () => {
  it('ships the default roles in team order, with the Coordinator as the main agent', () => {
    const roles = defaultRoles();
    expect(roles.map((r) => r.id)).toEqual(['po', 'tech-lead', 'designer', 'dev', 'security', 'qa', 'coordinator']);
    expect(roles.filter((r) => r.main).map((r) => r.id)).toEqual(['coordinator']);
    for (const r of roles) {
      expect(r.description.length).toBeGreaterThan(40);
      expect(r.prompt.length).toBeGreaterThan(r.main ? 100 : 200);
      expect(r.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(roles.find((r) => r.id === 'dev')!.readonly).toBe(false);
    expect(roles.find((r) => r.id === 'qa')!.readonly).toBe(true);
  });

  it('falls back to the file name for the id', () => {
    expect(parseRole('---\ntitle: Designer\n---\nDesign things.', 'designer').id).toBe('designer');
  });
});
