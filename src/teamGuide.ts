import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from './paths.js';
import { canonicalRole, parseRole, type ModelLevel } from './roles.js';
import { readTeamMeta, teamTemplateDir } from './teamTemplates.js';

export interface TeamGuideRole {
  id: string;
  title: string;
  short: string;
  color: string;
  description: string;
  accountability: string;
  /** Raw reference cell (may include markdown links). */
  references: string;
  modelLevel: ModelLevel | null;
  skills: string[];
  readonly: boolean;
  main: boolean;
}

export interface TeamGuide {
  id: string;
  revisedAt: string | null;
  roles: TeamGuideRole[];
}

const GUIDE_DIR = join(PACKAGE_ROOT, 'docs', 'teams');

function guideMarkdownPath(teamId: string): string | null {
  const fromDocs = join(GUIDE_DIR, `${teamId}.md`);
  if (existsSync(fromDocs)) return fromDocs;
  const root = teamTemplateDir(teamId);
  if (!root) return null;
  const bundled = join(root, 'team-guide.md');
  return existsSync(bundled) ? bundled : null;
}

function templateRoles(teamId: string): Map<string, ReturnType<typeof parseRole>> {
  const root = teamTemplateDir(teamId);
  const map = new Map<string, ReturnType<typeof parseRole>>();
  if (!root) return map;
  const dir = join(root, 'roles');
  if (!existsSync(dir)) return map;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
    const role = parseRole(readFileSync(join(dir, f), 'utf8'), f.replace(/\.md$/, ''));
    map.set(canonicalRole(role.id), role);
  }
  return map;
}

/** Full team guide: template role specs + accountability table from team docs. */
export function loadTeamGuide(teamId: string): TeamGuide | null {
  if (!teamTemplateDir(teamId)) return null;
  const meta = readTeamMeta(teamId);
  const table = (() => {
    const file = guideMarkdownPath(teamId);
    if (!file) return { id: teamId, revisedAt: null, roles: [] as { id: string; accountability: string; references: string }[] };
    return parseTeamGuideMd(teamId, readFileSync(file, 'utf8'));
  })();
  const tpl = templateRoles(teamId);
  const order = meta?.benchmarkRoles?.length ? meta.benchmarkRoles.map((id) => canonicalRole(id)) : [...tpl.keys()];
  const seen = new Set<string>();
  const roles: TeamGuideRole[] = [];
  const push = (id: string) => {
    const key = canonicalRole(id);
    if (seen.has(key)) return;
    seen.add(key);
    const row = table.roles.find((r) => canonicalRole(r.id) === key);
    const spec = tpl.get(key);
    if (!spec && !row) return;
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
  for (const id of order) push(id);
  for (const id of tpl.keys()) push(id);
  return { id: teamId, revisedAt: table.revisedAt, roles };
}

export function parseTeamGuideMd(teamId: string, text: string): { id: string; revisedAt: string | null; roles: { id: string; accountability: string; references: string }[] } {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let revisedAt: string | null = null;
  const rev = text.match(/\*\*Última revisão:\*\*\s*(\S+)/);
  if (rev) revisedAt = rev[1];

  const roles: { id: string; accountability: string; references: string }[] = [];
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
    if (cells.length < 3) continue;
    const head = cells[0].toLowerCase();
    if (cells[0].includes('---') || head === '---') continue;
    if (head.includes('papel') || head.includes('role')) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    const id = cells[0].replace(/^`+|`+$/g, '').trim();
    if (!id) continue;
    roles.push({ id, accountability: cells[1], references: cells[2] });
  }
  return { id: teamId, revisedAt, roles };
}