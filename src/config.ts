import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './paths.js';

export interface ProjectConfig {
  /** Display name in the dashboard (defaults to the folder name). */
  name?: string;
}

export const DEFAULT_CONFIG: ProjectConfig = {};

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
