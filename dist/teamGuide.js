import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from './paths.js';
import { canonicalRole, parseRole } from './roles.js';
import { readTeamMeta, teamTemplateDir } from './teamTemplates.js';
const GUIDE_DIR = join(PACKAGE_ROOT, 'docs', 'teams');
function guideMarkdownPath(teamId) {
    const fromDocs = join(GUIDE_DIR, `${teamId}.md`);
    if (existsSync(fromDocs))
        return fromDocs;
    const root = teamTemplateDir(teamId);
    if (!root)
        return null;
    const bundled = join(root, 'team-guide.md');
    return existsSync(bundled) ? bundled : null;
}
function templateRoles(teamId) {
    const root = teamTemplateDir(teamId);
    const map = new Map();
    if (!root)
        return map;
    const dir = join(root, 'roles');
    if (!existsSync(dir))
        return map;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
        const role = parseRole(readFileSync(join(dir, f), 'utf8'), f.replace(/\.md$/, ''));
        map.set(canonicalRole(role.id), role);
    }
    return map;
}
/** Full team guide: template role specs + accountability table from team docs. */
export function loadTeamGuide(teamId) {
    if (!teamTemplateDir(teamId))
        return null;
    const meta = readTeamMeta(teamId);
    const table = (() => {
        const file = guideMarkdownPath(teamId);
        if (!file)
            return { id: teamId, revisedAt: null, roles: [] };
        return parseTeamGuideMd(teamId, readFileSync(file, 'utf8'));
    })();
    const tpl = templateRoles(teamId);
    const order = meta?.benchmarkRoles?.length ? meta.benchmarkRoles.map((id) => canonicalRole(id)) : [...tpl.keys()];
    const seen = new Set();
    const roles = [];
    const push = (id) => {
        const key = canonicalRole(id);
        if (seen.has(key))
            return;
        seen.add(key);
        const row = table.roles.find((r) => canonicalRole(r.id) === key);
        const spec = tpl.get(key);
        if (!spec && !row)
            return;
        roles.push({
            id: key,
            title: spec?.title ?? key,
            short: spec?.short ?? key.slice(0, 3).toUpperCase(),
            color: spec?.color ?? '#9a98a8',
            description: spec?.description ?? '',
            accountability: row?.accountability ?? '',
            references: row?.references ?? '',
            modelLevel: spec?.modelLevel ?? null,
            skills: spec?.kiroTools ?? [],
            readonly: spec?.readonly ?? false,
            main: spec?.main ?? false,
        });
    };
    for (const id of order)
        push(id);
    for (const id of tpl.keys())
        push(id);
    return { id: teamId, revisedAt: table.revisedAt, roles };
}
export function parseTeamGuideMd(teamId, text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let revisedAt = null;
    const rev = text.match(/\*\*Última revisão:\*\*\s*(\S+)/);
    if (rev)
        revisedAt = rev[1];
    const roles = [];
    let inTable = false;
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|')) {
            inTable = false;
            continue;
        }
        const cells = trimmed
            .split('|')
            .map((c) => c.trim())
            .filter((_, i, arr) => i > 0 && i < arr.length - 1);
        if (cells.length < 3)
            continue;
        const head = cells[0].toLowerCase();
        if (cells[0].includes('---') || head === '---')
            continue;
        if (head.includes('papel') || head.includes('role')) {
            inTable = true;
            continue;
        }
        if (!inTable)
            continue;
        const id = cells[0].replace(/^`+|`+$/g, '').trim();
        if (!id)
            continue;
        roles.push({ id, accountability: cells[1], references: cells[2] });
    }
    return { id: teamId, revisedAt, roles };
}
