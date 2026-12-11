import { loadConfig } from './config.js';
import { listOfficialTeamRoleFilesEnriched, listPanelRoleFilesAt } from './panelRoles.js';
import { CUSTOM_TEAM_TEMPLATE, listPanelsAt, panelActivity } from './panels.js';
import { loadRoles } from './roles.js';
import { listProjectsAt } from './registry.js';
import { readBoard } from './board.js';
import { readRecentEventsAt } from './peerEvents.js';
function safeBoard(projectPath) {
    try {
        return readBoard(projectPath);
    }
    catch {
        return { version: 1, next: 1, cards: [] };
    }
}
function mapProjects(home, projects) {
    return projects.map((p) => {
        const c = loadConfig(p.path);
        return { ...p, name: c.name || p.name, panelId: c.panelId ?? null, teamTemplateId: c.teamTemplateId ?? null };
    });
}
function panelRolesFor(home) {
    return Object.fromEntries(listPanelsAt(home).map((p) => [
        p.id,
        p.teamTemplateId === CUSTOM_TEAM_TEMPLATE ? listPanelRoleFilesAt(home, p.id) : listOfficialTeamRoleFilesEnriched(p.teamTemplateId),
    ]));
}
/** Read-only hub payload for one devcrew home directory. */
export function snapshotEnvironment(env, liveSessions = []) {
    const home = env.home;
    const projects = mapProjects(home, listProjectsAt(home));
    const panels = listPanelsAt(home).map((pan) => ({
        ...pan,
        active: env.id === 'primary' ? panelActivity(pan, liveSessions) : panelActivity(pan, peerSessions(home)),
    }));
    return {
        id: env.id,
        kind: env.kind,
        label: env.label,
        writable: env.writable,
        projects,
        panels,
        panelRoles: panelRolesFor(home),
        boards: Object.fromEntries(projects.map((p) => [p.id, safeBoard(p.path)])),
        roles: Object.fromEntries(projects.map((p) => [p.id, loadRoles(p.path)])),
        sessions: env.id === 'primary' ? liveSessions : peerSessions(home),
        events: readRecentEventsAt(home, 200),
        turns: [],
    };
}
function peerSessions(home) {
    const events = readRecentEventsAt(home, 400);
    const byKey = new Map();
    for (const e of events) {
        if (!e.session)
            continue;
        const key = `${e.source}:${e.session}`;
        let s = byKey.get(key);
        if (!s) {
            s = {
                key,
                source: e.source,
                id: e.session,
                project: e.project,
                startedAt: e.at,
                lastAt: e.at,
                ended: false,
                prompts: 0,
                tools: 0,
                edits: 0,
                errors: 0,
                last: '',
                prompt: '',
                busy: false,
                active: [],
                models: {},
                model: null,
                agents: [],
            };
            byKey.set(key, s);
        }
        s.lastAt = Math.max(s.lastAt, e.at);
        if (e.project)
            s.project = e.project;
        if (e.kind === 'prompt')
            s.busy = true;
        if (e.kind === 'tool' || e.kind === 'file.edit')
            s.busy = true;
        if (e.kind === 'subagent.start' && e.role)
            s.active.push(e.role);
        if (e.kind === 'subagent.stop' && e.role) {
            const i = s.active.indexOf(e.role);
            if (i >= 0)
                s.active.splice(i, 1);
        }
        if (e.kind === 'stop' || e.kind === 'session.end')
            s.busy = false;
    }
    return [...byKey.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, 80);
}
