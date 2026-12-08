import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './paths.js';

export interface ProjectConfig {
  /** Display name in the dashboard. */
  name?: string;
  /** Model the dashboard uses to run roles. "inherit" leaves it to Claude Code's own setting. */
  model: string;
  /** Roles a pipeline run goes through, in order. */
  pipeline: string[];
  /** How many times QA can send a card back to the developer in one pipeline run. */
  maxFixLoops: number;
  /** Shell commands roles may run without asking (prefix match, `*` is a wildcard). */
  allowCommands: string[];
}

export const DEFAULT_CONFIG: ProjectConfig = {
  model: 'claude-opus-5-5',
  pipeline: ['po', 'tech-lead', 'dev', 'qa'],
  maxFixLoops: 2,
  allowCommands: [
    'git status*',
    'git diff*',
    'git log*',
    'git show*',
    'ls*',
    'cat *',
    'npm test*',
    'npm run *',
    'npx tsc*',
    'npx vitest*',
    'npx playwright*',
    'node --test*',
    'pnpm test*',
    'pnpm run *',
    'yarn test*',
    'pytest*',
  ],
};

export function configFile(project: string): string {
  return join(projectDir(project), 'config.json');
}

export function loadConfig(project: string): ProjectConfig {
  const file = configFile(project);
  if (!existsSync(file)) return { ...DEFAULT_CONFIG };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<ProjectConfig>;
    return { ...DEFAULT_CONFIG, ...raw };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/** True when a shell command matches one of the allowed patterns. Chained commands must all match. */
export function commandAllowed(command: string, patterns: string[]): boolean {
  const parts = command
    .split(/&&|\|\||;|\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return false;
  if (/[`$]\(|`/.test(command) || />\s*[^&]/.test(command.replace(/2>&1/g, ''))) return false;
  return parts.every((part) => {
    const cmd = part.replace(/\s*\|\s*(head|tail|grep|wc|sort)\b.*$/, '');
    return patterns.some((p) => globToRegex(p).test(cmd));
  });
}

function globToRegex(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}
