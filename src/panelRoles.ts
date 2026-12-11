import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from './files.js';
import { sync } from './init.js';
import { homeDir, projectDir, TEMPLATES } from './paths.js';
import { listProjects } from './registry.js';
import type { Panel } from './panels.js';
import { canonicalRole, takeRoleWarnings } from './roles.js';
import { loadTeamGuide } from './teamGuide.js';
import { teamTemplateDir } from './teamTemplates.js';
import { deleteRole, listRoleFiles, listRoleMarkdownDir, saveRole, type RoleFile, RoleError } from './server/rolesapi.js';

export type TemplateRoleFile = RoleFile & {
  accountability: string;
  references: string;
};

/** Team template id for user-defined panels (one panel per devcrew install). */
export const CUSTOM_TEAM_TEMPLATE = 'custom';

/** Fake project root: `panel-templates/<id>/.devcrew/roles/*.md` */
export function panelProjectRootAt(home: string, panelId: string) {
  return join(home, 'panel-templates', panelId);
}

export function panelProjectRoot(panelId: string) {
  return panelProjectRootAt(homeDir(), panelId);
}

/** Seeds the Coordinator role for a new custom panel. */
export function ensureCustomPanelTemplate(panelId: string) {
  const rolesDir = join(projectDir(panelProjectRoot(panelId)), 'roles');
  mkdirSync(rolesDir, { recursive: true });
  const coord = join(rolesDir, 'coordinator.md');
  if (existsSync(coord)) return;
  const seed = join(TEMPLATES, 'teams', 'software-delivery', 'roles', 'coordinator.md');
  if (existsSync(seed)) atomicWrite(coord, readFileSync(seed, 'utf8'));
}

export function listPanelRoleFilesAt(home: string, panelId: string): RoleFile[] {
  const root = panelProjectRootAt(home, panelId);
  if (!existsSync(join(projectDir(root), 'roles'))) return [];
  return listRoleFiles(root);
}

export function listPanelRoleFiles(panelId: string): RoleFile[] {
  ensureCustomPanelTemplate(panelId);
  return listRoleFiles(panelProjectRoot(panelId));
}

/** Benchmark roles shipped under `templates/teams/<id>/roles` (read-only in the dashboard). */
export function listOfficialTeamRoleFiles(teamTemplateId: string): RoleFile[] {
  const root = teamTemplateDir(teamTemplateId);
  if (!root) return [];
  return listRoleMarkdownDir(join(root, 'roles'));
}

/** Official roles plus accountability/references from `docs/teams/<id>.md`. */
export function listOfficialTeamRoleFilesEnriched(teamTemplateId: string): TemplateRoleFile[] {
  const roles = listOfficialTeamRoleFiles(teamTemplateId);
  const guide = loadTeamGuide(teamTemplateId);
  const byId = new Map((guide?.roles ?? []).map((r) => [canonicalRole(r.id), r]));
  return roles.map((role) => {
    const row = byId.get(canonicalRole(role.id));
    return {
      ...role,
      accountability: row?.accountability ?? '',
      references: row?.references ?? '',
    };
  });
}

export function savePanelRole(panelId: string, id: string, input: unknown): RoleFile {
  ensureCustomPanelTemplate(panelId);
  return saveRole(panelProjectRoot(panelId), id, input);
}

export function deletePanelRole(panelId: string, id: string): void {
  deleteRole(panelProjectRoot(panelId), id);
}

export function copyPanelRolesToProject(panelId: string, projectPath: string) {
  const src = join(projectDir(panelProjectRoot(panelId)), 'roles');
  const dest = join(projectDir(projectPath), 'roles');
  mkdirSync(dest, { recursive: true });
  if (!existsSync(src)) return;
  for (const f of readdirSync(src).filter((x) => x.endsWith('.md'))) {
    atomicWrite(join(dest, f), readFileSync(join(src, f), 'utf8'));
  }
}

/** Pushes panel roles into every linked project and runs `devcrew sync` on each. */
export function syncPanelToProjects(panel: Panel): {
  projects: Array<{ name: string; path: string; changes: Array<{ file: string; result: string; note?: string }> }>;
  warnings: string[];
} {
  if (!panel || panel.teamTemplateId !== CUSTOM_TEAM_TEMPLATE) throw new RoleError('Not a custom panel.');
  const panelId = panel.id;
  if (!listPanelRoleFiles(panelId).some((r) => !r.main)) {
    throw new RoleError('Add at least one team role (besides the Coordinator) before syncing.');
  }
  const entries = panel.projectIds.map((id) => listProjects().find((p) => p.id === id)).filter((x) => !!x);
  if (!entries.length) throw new RoleError('Link at least one devcrew project to this panel, then sync.');
  const warnings: string[] = [];
  const projects: Array<{ name: string; path: string; changes: Array<{ file: string; result: string; note?: string }> }> = [];
  for (const entry of entries) {
    copyPanelRolesToProject(panelId, entry.path);
    try {
      const changes = sync(entry.path).list.filter((c) => c.result !== 'unchanged' || c.note);
      warnings.push(...takeRoleWarnings());
      projects.push({ name: entry.name, path: entry.path, changes });
    } catch (e) {
      warnings.push(`${entry.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { projects, warnings };
}