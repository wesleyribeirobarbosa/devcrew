import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite } from './files.js';
import { loadConfig, saveConfig } from './config.js';
import { homeDir } from './paths.js';
import { listProjects } from './registry.js';
import { CUSTOM_TEAM_TEMPLATE, copyPanelRolesToProject, ensureCustomPanelTemplate, panelProjectRoot } from './panelRoles.js';
import { readTeamMeta } from './teamTemplates.js';
export { CUSTOM_TEAM_TEMPLATE };
const HUB_INBOX_VERSION = 1;
function panelsFileAt(home) {
    return join(home, 'panels.json');
}
function panelsFile() {
    return panelsFileAt(homeDir());
}
function readStoreAt(home) {
    try {
        const raw = JSON.parse(readFileSync(panelsFileAt(home), 'utf8'));
        if (!raw || !Array.isArray(raw.panels))
            return { panels: [] };
        return raw;
    }
    catch {
        return { panels: [] };
    }
}
function readStore() {
    try {
        const raw = JSON.parse(readFileSync(panelsFile(), 'utf8'));
        if (!raw || !Array.isArray(raw.panels))
            return { panels: [] };
        return raw;
    }
    catch {
        return { panels: [] };
    }
}
function writeStore(store) {
    atomicWrite(panelsFile(), JSON.stringify(store, null, 2) + '\n');
}
export class PanelDuplicateTeamError extends Error {
    constructor(teamTemplateId) {
        super(`A panel already exists for team template: ${teamTemplateId}`);
        this.name = 'PanelDuplicateTeamError';
    }
}
function panelDedupeKey(p) {
    return p.teamTemplateId === CUSTOM_TEAM_TEMPLATE ? `custom:${p.id}` : p.teamTemplateId;
}
/** One panel per official team template; merges legacy duplicates. Custom panels are never merged. */
function dedupePanelsByTeam(store) {
    const keepers = new Map();
    const drop = [];
    for (const p of store.panels) {
        const key = panelDedupeKey(p);
        const hit = keepers.get(key);
        if (!hit) {
            keepers.set(key, p);
            continue;
        }
        for (const pid of p.projectIds)
            if (!hit.projectIds.includes(pid))
                hit.projectIds.push(pid);
        const at = p.lastActiveAt && (!hit.lastActiveAt || p.lastActiveAt > hit.lastActiveAt) ? p.lastActiveAt : hit.lastActiveAt;
        hit.lastActiveAt = at ?? hit.lastActiveAt;
        drop.push(p);
    }
    if (!drop.length)
        return false;
    store.panels = [...keepers.values()];
    for (const dup of drop) {
        const keeper = keepers.get(panelDedupeKey(dup));
        for (const pid of dup.projectIds) {
            const proj = listProjects().find((x) => x.id === pid);
            if (!proj)
                continue;
            const cfg = loadConfig(proj.path);
            if (cfg.panelId === dup.id)
                saveConfig(proj.path, { panelId: keeper.id, teamTemplateId: keeper.teamTemplateId });
        }
    }
    return true;
}
export function panelForTeamTemplate(teamTemplateId) {
    return readStore().panels.find((p) => p.teamTemplateId === teamTemplateId) ?? null;
}
/** First open on inbox hub: no auto panel; projects stay unassigned until the user places them. */
function migrateToInboxHub(store) {
    if ((store.hubVersion ?? 0) >= HUB_INBOX_VERSION)
        return false;
    for (const p of listProjects().filter((x) => !x.watched)) {
        saveConfig(p.path, { panelId: undefined });
    }
    store.panels = [];
    store.hubVersion = HUB_INBOX_VERSION;
    return true;
}
/** Reconciles panel `projectIds` from project configs; never auto-creates panels or assignments. */
export function ensurePanelsMigrated() {
    const store = readStore();
    let dirty = migrateToInboxHub(store);
    const projects = listProjects().filter((p) => !p.watched);
    for (const pan of store.panels)
        pan.projectIds = [];
    for (const p of projects) {
        const cfg = loadConfig(p.path);
        const panel = cfg.panelId ? store.panels.find((x) => x.id === cfg.panelId) : null;
        if (panel) {
            if (!panel.projectIds.includes(p.id))
                panel.projectIds.push(p.id);
        }
        else if (cfg.panelId) {
            saveConfig(p.path, { panelId: undefined });
            dirty = true;
        }
    }
    dirty = dedupePanelsByTeam(store) || dirty;
    if (dirty)
        writeStore(store);
    return store.panels;
}
export function listPanelsAt(home) {
    return readStoreAt(home).panels;
}
export function listPanels() {
    return ensurePanelsMigrated();
}
export function panelById(id) {
    return listPanels().find((p) => p.id === id) ?? null;
}
export function createPanel(teamTemplateId, displayName) {
    const store = readStore();
    if (teamTemplateId !== CUSTOM_TEAM_TEMPLATE && store.panels.some((p) => p.teamTemplateId === teamTemplateId)) {
        throw new PanelDuplicateTeamError(teamTemplateId);
    }
    const meta = teamTemplateId === CUSTOM_TEAM_TEMPLATE ? null : readTeamMeta(teamTemplateId);
    const defaultName = teamTemplateId === CUSTOM_TEAM_TEMPLATE
        ? 'Novo painel'
        : (meta?.titlePt || meta?.title || teamTemplateId);
    const panel = {
        id: randomUUID(),
        name: (displayName?.trim() || defaultName).slice(0, 80),
        teamTemplateId,
        projectIds: [],
        createdAt: new Date().toISOString(),
        lastActiveAt: null,
    };
    store.panels.push(panel);
    writeStore(store);
    if (teamTemplateId === CUSTOM_TEAM_TEMPLATE)
        ensureCustomPanelTemplate(panel.id);
    return panel;
}
export function renamePanel(id, name) {
    const store = readStore();
    const p = store.panels.find((x) => x.id === id);
    if (!p || p.teamTemplateId !== CUSTOM_TEAM_TEMPLATE)
        return null;
    const next = name.trim().slice(0, 80);
    if (!next)
        throw new Error('Panel name is required.');
    p.name = next;
    writeStore(store);
    return p;
}
export function deletePanel(id) {
    const store = readStore();
    const i = store.panels.findIndex((p) => p.id === id);
    if (i === -1)
        return false;
    const [removed] = store.panels.splice(i, 1);
    for (const pid of removed.projectIds) {
        const proj = listProjects().find((p) => p.id === pid);
        if (proj) {
            const cfg = loadConfig(proj.path);
            if (cfg.panelId === id)
                saveConfig(proj.path, { panelId: undefined });
        }
    }
    writeStore(store);
    if (removed.teamTemplateId === CUSTOM_TEAM_TEMPLATE) {
        try {
            rmSync(panelProjectRoot(removed.id), { recursive: true, force: true });
        }
        catch { }
    }
    return true;
}
/** Removes a project from its panel and clears `panelId` so it shows in the hub inbox. */
export function unassignProjectFromPanel(projectPath) {
    const projects = listProjects();
    const entry = projects.find((p) => p.path === projectPath || p.id === projectPath);
    if (!entry || entry.watched)
        return null;
    const cfg = loadConfig(entry.path);
    const panelId = cfg.panelId;
    if (!panelId)
        return entry;
    const store = readStore();
    const panel = store.panels.find((p) => p.id === panelId);
    if (panel)
        panel.projectIds = panel.projectIds.filter((x) => x !== entry.id);
    writeStore(store);
    saveConfig(entry.path, { panelId: undefined });
    return entry;
}
export function assignProjectToPanel(panelId, projectPath) {
    const panel = panelById(panelId);
    if (!panel)
        return null;
    const projects = listProjects();
    const entry = projects.find((p) => p.path === projectPath || p.id === projectPath);
    if (!entry || entry.watched)
        return null;
    const id = entry.id;
    const store = readStore();
    for (const p of store.panels) {
        p.projectIds = p.projectIds.filter((x) => x !== id);
    }
    const hit = store.panels.find((p) => p.id === panelId);
    if (hit && !hit.projectIds.includes(id))
        hit.projectIds.push(id);
    writeConfigPanel(projectPath, panelId, panel.teamTemplateId);
    writeStore(store);
    if (panel.teamTemplateId === CUSTOM_TEAM_TEMPLATE)
        copyPanelRolesToProject(panelId, projectPath);
    return entry;
}
function writeConfigPanel(projectPath, panelId, teamTemplateId) {
    saveConfig(projectPath, { panelId, teamTemplateId });
}
export function touchPanel(panelId, at = new Date().toISOString()) {
    const store = readStore();
    const p = store.panels.find((x) => x.id === panelId);
    if (!p)
        return;
    p.lastActiveAt = at;
    writeStore(store);
}
/** Panel is active when a linked project has a busy session or recent events. */
export function panelActivity(panel, sessions, now = Date.now(), liveMs = 30 * 60 * 1000) {
    const ids = new Set(panel.projectIds);
    const paths = new Set(listProjects().filter((p) => ids.has(p.id)).map((p) => p.path));
    return sessions.some((s) => s.project && paths.has(s.project) && (s.busy || now - s.lastAt < liveMs));
}
