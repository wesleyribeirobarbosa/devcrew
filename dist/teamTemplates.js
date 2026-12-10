import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES } from './paths.js';
export const DEFAULT_TEAM_TEMPLATE = 'software-delivery';
/** Official team templates shipped under `templates/teams/<id>/`. */
export function teamTemplatesRoot() {
    return join(TEMPLATES, 'teams');
}
export function teamTemplateDir(id) {
    const dir = join(teamTemplatesRoot(), id);
    return existsSync(join(dir, 'TEAM.md')) ? dir : null;
}
export function listTeamTemplates() {
    const root = teamTemplatesRoot();
    if (!existsSync(root))
        return [];
    const out = [];
    for (const ent of readdirSync(root, { withFileTypes: true })) {
        if (!ent.isDirectory())
            continue;
        const meta = readTeamMeta(ent.name);
        if (meta)
            out.push(meta);
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
}
export function readTeamMeta(id) {
    const file = join(teamTemplatesRoot(), id, 'meta.json');
    if (!existsSync(file))
        return null;
    try {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof raw.id !== 'string' || typeof raw.title !== 'string')
            return null;
        return { ...raw, id: raw.id || id };
    }
    catch {
        return null;
    }
}
