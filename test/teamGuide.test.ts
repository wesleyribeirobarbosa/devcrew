import { describe, expect, it } from 'vitest';
import { loadTeamGuide, parseTeamGuideMd } from '../src/teamGuide.js';

describe('teamGuide', () => {
  it('parses role table from team doc', () => {
    const md = `# Game

| Papel | Accountability | Referências |
| --- | --- | --- |
| \`producer\` | Escopo, cronograma | Game Production Handbook |
| \`qa\` | Playability | QA em games |

**Última revisão:** 2026-12-10
`;
    const g = parseTeamGuideMd('game-development', md);
    expect(g.roles).toHaveLength(2);
    expect(g.roles[0].id).toBe('producer');
    expect(g.revisedAt).toBe('2026-12-10');
  });

  it('merges role specs from template with accountability from docs', () => {
    const g = loadTeamGuide('software-delivery');
    expect(g).not.toBeNull();
    const po = g!.roles.find((r) => r.id === 'po');
    expect(po?.description.length).toBeGreaterThan(20);
    expect(po?.accountability).toMatch(/backlog|Valor/i);
    expect(po?.references).toContain('Scrum');
    expect(po?.skills?.length).toBeGreaterThan(0);
    expect(po?.modelLevel).toBe('balanced');
  });
});