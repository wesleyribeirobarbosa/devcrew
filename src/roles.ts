import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFrontmatter } from './frontmatter.js';
import { TEMPLATES, projectDir } from './paths.js';

export type ModelLevel = 'strong' | 'balanced' | 'light';
export const MODEL_LEVELS: ModelLevel[] = ['strong', 'balanced', 'light'];
export interface Role {
  id: string;
  /** Agent name used by the editors (subagent name). */
  name: string;
  title: string;
  short: string;
  color: string;
  description: string;
  readonly: boolean;
  /** Stands for the main agent working without subagents (the Coordinator). Not generated into the editors. */
  main: boolean;
  /** Recommended model level (text only; never changes what is generated). Undefined when not set or invalid. */
  modelLevel?: ModelLevel;
  kiroTools: string[];
  prompt: string;
}

export function parseRole(text: string, fallbackId: string): Role {
  const { data, body } = parseFrontmatter(text);
  const id = String(data.id ?? fallbackId);
  return {
    id,
    name: String(data.name ?? id),
    title: String(data.title ?? id),
    short: String(data.short ?? id.slice(0, 3).toUpperCase()),
    color: /^#[0-9a-fA-F]{3,8}$/.test(String(data.color ?? '')) ? String(data.color) : '#9a98a8',
    description: String(data.description ?? ''),
    readonly: data.readonly === true,
    main: data.main === true,
    modelLevel: MODEL_LEVELS.find((l) => l === data.model_level),
    kiroTools: Array.isArray(data.kiro_tools) ? data.kiro_tools : ['read', 'write', 'shell', 'web', '@devcrew'],
    prompt: body.trim(),
  };
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A role id or agent name becomes a file name in every editor's folder, so it may not carry a path or control characters. */
export const validRoleName = (v: string) => SAFE_NAME.test(v) && !v.includes('..');
/** Why roles were skipped since the last call (`init` and `sync` print them). */
const warnings: string[] = [];
export function takeRoleWarnings(): string[] {
  return warnings.splice(0);
}
function readRolesFrom(dir: string): Role[] {
  if (!existsSync(dir)) return [];
  const out: Role[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    const role = parseRole(readFileSync(join(dir, f), 'utf8'), f.replace(/\.md$/, ''));
    if (!validRoleName(role.id) || !validRoleName(role.name)) {
      const msg = `Role file ${f} skipped: its id and name must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ and not contain "..".`;
      if (!warnings.includes(msg)) warnings.push(msg);
      continue;
    }
    out.push(role);
  }
  return out;
}

export const ROLE_ORDER = ['po', 'tech-lead', 'designer', 'dev', 'security', 'qa', 'coordinator'];
/** Old role ids that still mean a current role: events, cards and role files from before the rename. */
export const ROLE_ALIASES: Record<string, string> = { intern: 'coordinator' };
const OLD_LABELS: Record<string, { title: string; short: string }> = { intern: { title: 'Intern', short: 'INT' } };
const NEW_LABELS: Record<string, { title: string; short: string }> = { coordinator: { title: 'Coordinator', short: 'COO' } };
/** The current id for a role id or agent name (an old alias becomes the role it was renamed to). */
export function canonicalRole(idOrName: string): string;
export function canonicalRole(idOrName: string | null | undefined): string | null;
export function canonicalRole(idOrName: string | null | undefined): string | null {
  if (!idOrName) return idOrName ?? null;
  return ROLE_ALIASES[idOrName.toLowerCase()] ?? idOrName;
}
/**
 * A role file with an old id (an intern.md that `devcrew sync` has not migrated yet) counts as the
 * role it was renamed to. When both files are there, the current one wins, so the team never
 * shows the same role twice.
 */
function canonical(roles: Role[]): Role[] {
  const out: Role[] = [];
  for (const r of roles) {
    const id = canonicalRole(r.id);
    if (id === r.id) {
      const i = out.findIndex((x) => x.id === id);
      if (i !== -1) out.splice(i, 1);
      out.push(r);
      continue;
    }
    if (out.some((x) => x.id === id)) continue;
    const old = OLD_LABELS[r.id];
    out.push({
      ...r,
      id,
      name: canonicalRole(r.name),
      title: old && r.title === old.title ? NEW_LABELS[id].title : r.title,
      short: old && r.short === old.short ? NEW_LABELS[id].short : r.short,
    });
  }
  return out;
}

function ordered(roles: Role[]): Role[] {
  const rank = (r: Role) => {
    const i = ROLE_ORDER.indexOf(r.id);
    return i === -1 ? ROLE_ORDER.length : i;
  };
  return canonical(roles).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

export function defaultRoles(): Role[] {
  return ordered(readRolesFrom(join(TEMPLATES, 'roles')));
}

/** The project's roles (from .devcrew/roles), or the defaults when the project has none. */
export function loadRoles(project?: string): Role[] {
  if (project) {
    const own = readRolesFrom(join(projectDir(project), 'roles'));
    if (own.length) return ordered(own);
  }
  return defaultRoles();
}

/** Roles that become subagents in the editors (everything but the main-agent role). */
export function subagentRoles(roles: Role[]): Role[] {
  return roles.filter((r) => !r.main);
}

/** Finds a role by id or by its agent name. An old alias (intern) finds the role it was renamed to. */
export function findRole(roles: Role[], idOrName: string | null | undefined): Role | undefined {
  if (!idOrName) return undefined;
  const key = canonicalRole(idOrName.toLowerCase());
  return roles.find((r) => canonicalRole(r.id) === key || canonicalRole(r.name.toLowerCase()) === key);
}
