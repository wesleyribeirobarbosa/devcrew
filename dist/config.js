import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './paths.js';
export const DEFAULT_CONFIG = {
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
export function configFile(project) {
    return join(projectDir(project), 'config.json');
}
export function loadConfig(project) {
    const file = configFile(project);
    if (!existsSync(file))
        return { ...DEFAULT_CONFIG };
    try {
        const raw = JSON.parse(readFileSync(file, 'utf8'));
        return { ...DEFAULT_CONFIG, ...raw };
    }
    catch {
        return { ...DEFAULT_CONFIG };
    }
}
/** True when a shell command matches one of the allowed patterns. Chained commands must all match. */
export function commandAllowed(command, patterns) {
    const parts = command
        .split(/&&|\|\||;|\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    if (!parts.length)
        return false;
    if (/[`$]\(|`/.test(command) || />\s*[^&]/.test(command.replace(/2>&1/g, '')))
        return false;
    return parts.every((part) => {
        const cmd = part.replace(/\s*\|\s*(head|tail|grep|wc|sort)\b.*$/, '');
        return patterns.some((p) => globToRegex(p).test(cmd));
    });
}
function globToRegex(glob) {
    const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`);
}
