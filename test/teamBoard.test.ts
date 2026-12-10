import { describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { columnOwnersForProject, roleKindForProject } from '../src/teamBoard.js';
import { saveConfig } from '../src/config.js';
import { tempDir } from './helpers.js';

describe('teamBoard', () => {
  it('uses template column owners and role kinds', () => {
    const project = tempDir();
    init(project, { mcp: { command: 'devcrew', args: ['mcp'] }, team: 'product-design' });
    const owners = columnOwnersForProject(project);
    expect(owners.backlog).toBe('design-lead');
    expect(owners.qa).toBe('design-qa');
    expect(roleKindForProject(project, 'ui-designer')).toBe('dev');
    expect(roleKindForProject(project, 'design-qa')).toBe('qa');

    saveConfig(project, { teamTemplateId: 'game-development' });
    expect(columnOwnersForProject(project).doing).toBe('game-dev');
    expect(roleKindForProject(project, 'game-dev')).toBe('dev');
  });
});