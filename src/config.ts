import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from './files.js';
import { projectDir } from './paths.js';
export const DEFAULT_TEAM_TEMPLATE = 'software-delivery';

export interface ProjectConfig {
  /** Display name in the dashboard (defaults to the folder name). */
  name?: string;
  /** Dashboard panel that owns this project (exactly one). */
  panelId?: string;
  /** Installed team template id (`templates/teams/<id>/`). */
  teamTemplateId?: string;
}

export const DEFAULT_CONFIG: ProjectConfig = { teamTemplateId: DEFAULT_TEAM_TEMPLATE };

export function configFile(project: string): string {
  return join(projectDir(project), 'config.json');
}

export function loadConfig(project: string): ProjectConfig {
  const file = configFile(project);
  if (!existsSync(file)) return { ...DEFAULT_CONFIG };
  try {
    return { ...DEFAULT_CONFIG, ...(JSON.parse(readFileSync(file, 'utf8')) as ProjectConfig) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/** Merges fields into `.devcrew/config.json` (undefined removes a key). */
export function saveConfig(project: string, patch: Partial<ProjectConfig>) {
  const next: ProjectConfig = { ...loadConfig(project), ...patch };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (next as Record<string, unknown>)[k];
  }
  atomicWrite(configFile(project), JSON.stringify(next, null, 2) + '\n');
}
