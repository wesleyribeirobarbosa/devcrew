import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from '../files.js';
import { parseFrontmatter, stringifyFrontmatter } from '../frontmatter.js';
import { sync } from '../init.js';
import { projectDir } from '../paths.js';
import { MODEL_LEVELS, takeRoleWarnings, validRoleName } from '../roles.js';
/**
 * The Settings > Roles tab of the dashboard. It edits `.devcrew/roles/*.md` and runs `devcrew sync`,
 * exactly what you would do by hand. It never starts, stops or messages an agent.
 */
export class RoleError extends Error {
}
const KIRO_TOOLS = ['read', 'write', 'shell', 'web', '@devcrew'];
const HEX = /^#[0-9a-fA-F]{3,8}$/;
const rolesDir = (project) => join(projectDir(project), 'roles');
export function hasRoles(project) {
    return existsSync(rolesDir(project));
}
function toFile(id, text) {
    const { data, body } = parseFrontmatter(text);
    return {
        id: String(data.id ?? id),
        name: String(data.name ?? id),
        title: String(data.title ?? id),
        short: String(data.short ?? id.slice(0, 3).toUpperCase()),
        color: HEX.test(String(data.color ?? '')) ? String(data.color) : '#9a98a8',
        description: String(data.description ?? ''),
        readonly: data.readonly === true,
        main: data.main === true,
        modelLevel: MODEL_LEVELS.includes(String(data.model_level)) ? String(data.model_level) : '',
        kiroTools: Array.isArray(data.kiro_tools) ? data.kiro_tools.map(String) : [...KIRO_TOOLS],
        prompt: body.trim(),
    };
}
export function listRoleFiles(project) {
    const dir = rolesDir(project);
    if (!existsSync(dir))
        return [];
    return listRoleMarkdownDir(dir);
}
/** Reads `*.md` role files from an arbitrary directory (team templates, panel blueprints). */
export function listRoleMarkdownDir(dir) {
    if (!existsSync(dir))
        return [];
    return readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort()
        .map((f) => toFile(f.replace(/\.md$/, ''), readFileSync(join(dir, f), 'utf8')));
}
const oneLine = (v, max, what) => {
    const s = typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim() : '';
    if (s.length > max)
        throw new RoleError(`${what} is too long (at most ${max} characters).`);
    return s;
};
/** Creates or replaces a role file. Keys the form does not know (custom front matter) are kept. */
export function saveRole(project, id, input) {
    if (!hasRoles(project))
        throw new RoleError('This project has no .devcrew/roles. Run `devcrew init` there first.');
    if (!validRoleName(id))
        throw new RoleError('The id must use letters, digits, ".", "-" or "_" (up to 64), start with a letter or digit and not contain "..".');
    const i = input && typeof input === 'object' ? input : {};
    const name = oneLine(i.name, 64, 'Name') || id;
    if (!validRoleName(name))
        throw new RoleError('The agent name must use letters, digits, ".", "-" or "_".');
    const title = oneLine(i.title, 60, 'Title');
    if (!title)
        throw new RoleError('A role needs a title.');
    const short = oneLine(i.short, 6, 'Short code').toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(short))
        throw new RoleError('The short code must be 1 to 6 letters or digits.');
    const color = oneLine(i.color, 9, 'Colour');
    if (!HEX.test(color))
        throw new RoleError('The colour must be a hex value such as #ff8a3d.');
    const description = oneLine(i.description, 1000, 'Description');
    if (!description)
        throw new RoleError('A role needs a description: the editors use it to decide when to call the role.');
    const level = typeof i.modelLevel === 'string' ? i.modelLevel : '';
    if (level && !MODEL_LEVELS.includes(level))
        throw new RoleError('The model level must be strong, balanced or light.');
    const tools = Array.isArray(i.kiroTools) ? [...new Set(i.kiroTools.map(String))] : KIRO_TOOLS;
    if (tools.some((t) => !KIRO_TOOLS.includes(t)))
        throw new RoleError(`Kiro tools must be among ${KIRO_TOOLS.join(', ')}.`);
    const prompt = typeof i.prompt === 'string' ? i.prompt.replace(/\r\n/g, '\n').trim() : '';
    if (!prompt)
        throw new RoleError('A role needs a prompt: what it does, what it never does and whom it hands work to.');
    if (prompt.length > 50_000)
        throw new RoleError('The prompt is too long (at most 50,000 characters).');
    const file = join(rolesDir(project), `${id}.md`);
    let keep = {};
    if (existsSync(file))
        keep = parseFrontmatter(readFileSync(file, 'utf8')).data;
    const readonly = i.readonly === true;
    const data = { ...keep, id, name, title, short, color, description, readonly, kiro_tools: readonly ? tools.filter((t) => t !== 'write') : tools };
    if (level)
        data.model_level = level;
    else
        delete data.model_level;
    atomicWrite(file, stringifyFrontmatter(data, `${prompt}\n`));
    return toFile(id, readFileSync(file, 'utf8'));
}
/** Deletes a role file. The main agent's role (the Coordinator) cannot be deleted. */
export function deleteRole(project, id) {
    if (!validRoleName(id))
        throw new RoleError('Unknown role.');
    const file = join(rolesDir(project), `${id}.md`);
    if (!existsSync(file))
        throw new RoleError('Unknown role.');
    if (toFile(id, readFileSync(file, 'utf8')).main)
        throw new RoleError('The Coordinator is the main agent itself and cannot be deleted.');
    rmSync(file);
}
/** `devcrew sync` for one project: what the CLI prints, as data. */
export function syncRoles(project) {
    if (!hasRoles(project))
        throw new RoleError('This project has no .devcrew/roles. Run `devcrew init` there first.');
    const changes = sync(project).list.filter((c) => c.result !== 'unchanged' || c.note);
    return { changes, warnings: takeRoleWarnings() };
}
