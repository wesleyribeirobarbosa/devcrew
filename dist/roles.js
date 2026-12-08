import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontmatter } from './frontmatter.js';
import { TEMPLATES, projectDir } from './paths.js';
export function parseRole(text, fallbackId) {
    const { data, body } = parseFrontmatter(text);
    const id = String(data.id ?? fallbackId);
    return {
        id,
        name: String(data.name ?? id),
        title: String(data.title ?? id),
        short: String(data.short ?? id.slice(0, 3).toUpperCase()),
        color: String(data.color ?? '#9a98a8'),
        description: String(data.description ?? ''),
        readonly: data.readonly === true,
        main: data.main === true,
        kiroTools: Array.isArray(data.kiro_tools) ? data.kiro_tools : ['read', 'write', 'shell', 'web', '@devcrew'],
        prompt: body.trim(),
    };
}
function readRolesFrom(dir) {
    if (!existsSync(dir))
        return [];
    return readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort()
        .map((f) => parseRole(readFileSync(join(dir, f), 'utf8'), f.replace(/\.md$/, '')));
}
export const ROLE_ORDER = ['po', 'tech-lead', 'dev', 'security', 'qa', 'intern'];
function ordered(roles) {
    const rank = (r) => {
        const i = ROLE_ORDER.indexOf(r.id);
        return i === -1 ? ROLE_ORDER.length : i;
    };
    return [...roles].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}
export function defaultRoles() {
    return ordered(readRolesFrom(join(TEMPLATES, 'roles')));
}
/** The project's roles (from .devcrew/roles), or the defaults when the project has none. */
export function loadRoles(project) {
    if (project) {
        const own = readRolesFrom(join(projectDir(project), 'roles'));
        if (own.length)
            return ordered(own);
    }
    return defaultRoles();
}
/** Roles that become subagents in the editors (everything but the main-agent role). */
export function subagentRoles(roles) {
    return roles.filter((r) => !r.main);
}
/** Finds a role by id or by its agent name. */
export function findRole(roles, idOrName) {
    if (!idOrName)
        return undefined;
    const key = idOrName.toLowerCase();
    return roles.find((r) => r.id === key || r.name.toLowerCase() === key);
}
