import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from './files.js';
import { sync } from './init.js';
import { homeDir, projectDir, TEMPLATES } from './paths.js';
import { listProjects } from './registry.js';
import { takeRoleWarnings } from './roles.js';
import { deleteRole, listRoleFiles, saveRole, RoleError } from './server/rolesapi.js';
/** Team template id for user-defined panels (one panel per devcrew install). */
export const CUSTOM_TEAM_TEMPLATE = 'custom';
/** Fake project root: `panel-templates/<id>/.devcrew/roles/*.md` */
export function panelProjectRoot(panelId) {
    return join(homeDir(), 'panel-templates', panelId);
}
/** Seeds the Coordinator role for a new custom panel. */
export function ensureCustomPanelTemplate(panelId) {
    const rolesDir = join(projectDir(panelProjectRoot(panelId)), 'roles');
    mkdirSync(rolesDir, { recursive: true });
    const coord = join(rolesDir, 'coordinator.md');
    if (existsSync(coord))
        return;
    const seed = join(TEMPLATES, 'teams', 'software-delivery', 'roles', 'coordinator.md');
    if (existsSync(seed))
        atomicWrite(coord, readFileSync(seed, 'utf8'));
}
export function listPanelRoleFiles(panelId) {
    ensureCustomPanelTemplate(panelId);
    return listRoleFiles(panelProjectRoot(panelId));
}
export function savePanelRole(panelId, id, input) {
    ensureCustomPanelTemplate(panelId);
    return saveRole(panelProjectRoot(panelId), id, input);
}
export function deletePanelRole(panelId, id) {
    deleteRole(panelProjectRoot(panelId), id);
}
export function copyPanelRolesToProject(panelId, projectPath) {
    const src = join(projectDir(panelProjectRoot(panelId)), 'roles');
    const dest = join(projectDir(projectPath), 'roles');
    mkdirSync(dest, { recursive: true });
    if (!existsSync(src))
        return;
    for (const f of readdirSync(src).filter((x) => x.endsWith('.md'))) {
        atomicWrite(join(dest, f), readFileSync(join(src, f), 'utf8'));
    }
}
/** Pushes panel roles into every linked project and runs `devcrew sync` on each. */
export function syncPanelToProjects(panel) {
    if (!panel || panel.teamTemplateId !== CUSTOM_TEAM_TEMPLATE)
        throw new RoleError('Not a custom panel.');
    const panelId = panel.id;
    if (!listPanelRoleFiles(panelId).some((r) => !r.main)) {
        throw new RoleError('Add at least one team role (besides the Coordinator) before syncing.');
    }
    const entries = panel.projectIds.map((id) => listProjects().find((p) => p.id === id)).filter((x) => !!x);
    if (!entries.length)
        throw new RoleError('Link at least one devcrew project to this panel, then sync.');
    const warnings = [];
    const projects = [];
    for (const entry of entries) {
        copyPanelRolesToProject(panelId, entry.path);
        try {
            const changes = sync(entry.path).list.filter((c) => c.result !== 'unchanged' || c.note);
            warnings.push(...takeRoleWarnings());
            projects.push({ name: entry.name, path: entry.path, changes });
        }
        catch (e) {
            warnings.push(`${entry.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    return { projects, warnings };
}
