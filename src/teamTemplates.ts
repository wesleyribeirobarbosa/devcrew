import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES } from './paths.js';

export const DEFAULT_TEAM_TEMPLATE = 'software-delivery';

export type ColumnId = 'backlog' | 'todo' | 'doing' | 'review' | 'qa' | 'done';

export interface TeamTemplateMeta {
  id: string;
  title: string;
  titlePt: string;
  description: string;
  descriptionPt: string;
  version: number;
  benchmarkRoles: string[];
  doc: string;
  /** Default assignee per open column for this template. */
  columnOwners?: Partial<Record<ColumnId, string>>;
  autoboard?: {
    /** Template role id → software-equivalent flow bucket for automatic board moves. */
    roleKinds?: Record<string, 'po' | 'tech-lead' | 'dev' | 'designer' | 'security' | 'qa'>;
  };
}

/** Official team templates shipped under `templates/teams/<id>/`. */
export function teamTemplatesRoot(): string {
  return join(TEMPLATES, 'teams');
}

export function teamTemplateDir(id: string): string | null {
  const dir = join(teamTemplatesRoot(), id);
  return existsSync(join(dir, 'TEAM.md')) ? dir : null;
}

export function listTeamTemplates(): TeamTemplateMeta[] {
  const root = teamTemplatesRoot();
  if (!existsSync(root)) return [];
  const out: TeamTemplateMeta[] = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const meta = readTeamMeta(ent.name);
    if (meta) out.push(meta);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export function readTeamMeta(id: string): TeamTemplateMeta | null {
  const file = join(teamTemplatesRoot(), id, 'meta.json');
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as TeamTemplateMeta;
    if (typeof raw.id !== 'string' || typeof raw.title !== 'string') return null;
    return { ...raw, id: raw.id || id };
  } catch {
    return null;
  }
}
