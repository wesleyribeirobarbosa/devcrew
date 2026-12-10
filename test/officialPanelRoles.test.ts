import { beforeEach, describe, expect, it } from 'vitest';
import { createPanel, ensurePanelsMigrated } from '../src/panels.js';
import { listOfficialTeamRoleFilesEnriched } from '../src/panelRoles.js';
import { isolateHome } from './helpers.js';

beforeEach(() => isolateHome());

describe('official panel roles API data', () => {
  it('loads product-design roles distinct from software-delivery', () => {
    ensurePanelsMigrated();
    const design = createPanel('product-design');
    const roles = listOfficialTeamRoleFilesEnriched(design.teamTemplateId);
    const ids = roles.map((r) => r.id);
    expect(ids).toContain('design-lead');
    expect(ids).not.toContain('tech-lead');
    expect(roles.every((r) => r.prompt.length > 50)).toBe(true);
    const po = roles.find((r) => r.id === 'design-lead');
    expect(po?.references?.length).toBeGreaterThan(0);
    expect(po?.accountability?.length).toBeGreaterThan(0);
  });
});