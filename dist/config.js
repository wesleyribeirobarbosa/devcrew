import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './paths.js';
export const DEFAULT_CONFIG = {};
export function configFile(project) {
    return join(projectDir(project), 'config.json');
}
export function loadConfig(project) {
    const file = configFile(project);
    if (!existsSync(file))
        return { ...DEFAULT_CONFIG };
    try {
        return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(file, 'utf8')) };
    }
    catch {
        return { ...DEFAULT_CONFIG };
    }
}
