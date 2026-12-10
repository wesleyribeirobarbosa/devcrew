import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('ide-doc-watch', () => {
  it('keeps config, baseline and script in sync', () => {
    const dir = join(process.cwd(), 'scripts/ide-doc-watch');
    const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    const baseline = JSON.parse(readFileSync(join(dir, 'baseline.json'), 'utf8'));
    expect(config.sources.length).toBeGreaterThanOrEqual(5);
    for (const s of config.sources) {
      expect(baseline.sources[s.id]?.sha256).toMatch(/^[a-f0-9]{64}$/);
      for (const term of s.requiredTerms) {
        expect(baseline.sources[s.id].required[term]).toBe(true);
      }
    }
  });
});