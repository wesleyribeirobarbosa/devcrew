import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from './files.js';
import { projectDir } from './paths.js';
export const DEFAULT_TEAM_TEMPLATE = 'software-delivery';
export const DEFAULT_CONFIG = { teamTemplateId: DEFAULT_TEAM_TEMPLATE };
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
/** Merges fields into `.devcrew/config.json` (undefined removes a key). */
export function saveConfig(project, patch) {
    const next = { ...loadConfig(project), ...patch };
    for (const [k, v] of Object.entries(patch)) {
        if (v === undefined)
            delete next[k];
    }
    atomicWrite(configFile(project), JSON.stringify(next, null, 2) + '\n');
}
