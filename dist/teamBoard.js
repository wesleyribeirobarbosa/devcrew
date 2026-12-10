import { loadConfig } from './config.js';
import { DEFAULT_TEAM_TEMPLATE, readTeamMeta } from './teamTemplates.js';
/** Software-delivery defaults (also fallback for unknown templates). */
export const DEFAULT_COLUMN_OWNERS = {
    backlog: 'po',
    todo: 'tech-lead',
    doing: 'dev',
    review: 'tech-lead',
    qa: 'qa',
};
export function teamTemplateIdForProject(projectPath) {
    return loadConfig(projectPath).teamTemplateId ?? DEFAULT_TEAM_TEMPLATE;
}
export function columnOwnersForProject(projectPath) {
    const meta = readTeamMeta(teamTemplateIdForProject(projectPath));
    return { ...DEFAULT_COLUMN_OWNERS, ...(meta?.columnOwners ?? {}) };
}
/** Maps a template role id to autoboard behavior bucket (software-equivalent flow). */
export function roleKindForProject(projectPath, roleId) {
    const tid = teamTemplateIdForProject(projectPath);
    const meta = readTeamMeta(tid);
    const mapped = meta?.autoboard?.roleKinds?.[roleId];
    if (mapped)
        return mapped;
    if (roleId === 'po' ||
        roleId === 'tech-lead' ||
        roleId === 'dev' ||
        roleId === 'designer' ||
        roleId === 'security' ||
        roleId === 'qa') {
        return roleId;
    }
    return roleId;
}
