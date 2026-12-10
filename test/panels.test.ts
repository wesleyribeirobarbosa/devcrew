import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, saveConfig } from '../src/config.js';
import { init } from '../src/init.js';
import {
  CUSTOM_TEAM_TEMPLATE,
  PanelDuplicateTeamError,
  assignProjectToPanel,
  unassignProjectFromPanel,
  createPanel,
  ensurePanelsMigrated,
  listPanels,
  panelById,
  renamePanel,
} from '../src/panels.js';
import { listPanelRoleFiles } from '../src/panelRoles.js';
import { listProjects } from '../src/registry.js';
import { listTeamTemplates } from '../src/teamTemplates.js';
import { isolateHome, tempDir, writeJson } from './helpers.js';

beforeEach(() => isolateHome());

describe('panels', () => {
  it('ships official team templates including software-delivery', () => {
    const ids = listTeamTemplates().map((t) => t.id);
    expect(ids).toContain('software-delivery');
  });

  it('leaves new projects unassigned until the user picks a panel', () => {
    const project = tempDir();
    init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
    const panels = ensurePanelsMigrated();
    expect(panels).toHaveLength(0);
    expect(loadConfig(project).panelId).toBeUndefined();
  });

  it('runs inbox hub migration once and clears auto panels', () => {
    const project = tempDir();
    init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
    const file = join(process.env.DEVCREW_HOME!, 'panels.json');
    writeJson(file, {
      hubVersion: 0,
      panels: [
        {
          id: 'legacy',
          name: 'Legacy',
          teamTemplateId: 'software-delivery',
          projectIds: [listProjects().find((p) => p.path === project)!.id],
          createdAt: new Date().toISOString(),
          lastActiveAt: null,
        },
      ],
    });
    saveConfig(project, { panelId: 'legacy', teamTemplateId: 'software-delivery' });
    const panels = ensurePanelsMigrated();
    expect(panels).toHaveLength(0);
    expect(loadConfig(project).panelId).toBeUndefined();
    expect(JSON.parse(readFileSync(file, 'utf8')).hubVersion).toBe(1);
  });

  it('unassigns a project back to the hub inbox', () => {
    const project = tempDir();
    init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
    ensurePanelsMigrated();
    const design = createPanel('product-design');
    assignProjectToPanel(design.id, project);
    expect(loadConfig(project).panelId).toBe(design.id);
    unassignProjectFromPanel(project);
    expect(loadConfig(project).panelId).toBeUndefined();
    expect(panelById(design.id)!.projectIds).not.toContain(listProjects().find((p) => p.path === project)!.id);
  });

  it('creates a panel and assigns a project', () => {
    const project = tempDir();
    init(project, { mcp: { command: 'devcrew', args: ['mcp'] } });
    ensurePanelsMigrated();
    const design = createPanel('product-design');
    const entry = listProjects().find((p) => p.path === project)!;
    assignProjectToPanel(design.id, project);
    expect(loadConfig(project).panelId).toBe(design.id);
    expect(panelById(design.id)!.projectIds).toContain(entry.id);
    expect(listPanels().length).toBeGreaterThanOrEqual(1);
  });

  it('rejects two panels with the same team template', () => {
    ensurePanelsMigrated();
    createPanel('product-design');
    expect(() => createPanel('product-design')).toThrow(PanelDuplicateTeamError);
  });

  it('dedupes duplicate team panels on migrate', () => {
    ensurePanelsMigrated();
    const game = createPanel('game-development');
    const file = join(process.env.DEVCREW_HOME!, 'panels.json');
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { panels: typeof game[] };
    raw.panels.push({ ...game, id: 'duplicate-game-panel', projectIds: [], name: 'dup' });
    writeJson(file, raw);
    const panels = ensurePanelsMigrated();
    expect(panels.filter((p) => p.teamTemplateId === 'game-development')).toHaveLength(1);
  });

  it('creates a custom panel with coordinator seed role', () => {
    ensurePanelsMigrated();
    const custom = createPanel(CUSTOM_TEAM_TEMPLATE);
    expect(custom.teamTemplateId).toBe('custom');
    const roles = listPanelRoleFiles(custom.id);
    expect(roles.some((r) => r.id === 'coordinator')).toBe(true);
    const second = createPanel(CUSTOM_TEAM_TEMPLATE);
    expect(second.id).not.toBe(custom.id);
  });

  it('renames a custom panel', () => {
    ensurePanelsMigrated();
    const custom = createPanel(CUSTOM_TEAM_TEMPLATE);
    const renamed = renamePanel(custom.id, 'Meu time');
    expect(renamed?.name).toBe('Meu time');
  });
});