import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { startServer } from '../src/server/http.js';
import { isolateHome, tempDir } from './helpers.js';

let server: Awaited<ReturnType<typeof startServer>>;
let home: string;
let a: string;
let b: string;

beforeAll(async () => {
  home = isolateHome();
  a = tempDir('proj-a-');
  b = tempDir('proj-b-');
  init(a, { mcp: { command: 'devcrew', args: ['mcp'] } });
  init(b, { mcp: { command: 'devcrew', args: ['mcp'] } });
  server = await startServer({ port: 0 });
});
afterAll(() => server.close());

const post = (path: string, body: unknown) => fetch(`${server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const state = async () => (await fetch(`${server.url}/api/state`)).json();
const prompt = (cwd: string, session: string) => post('/api/hook', { tool: 'claude', projectDir: cwd, data: { hook_event_name: 'UserPromptSubmit', session_id: session, prompt: 'hi', cwd } });
const idOf = async (path: string) => (await state()).projects.find((p: any) => p.path === path).id;

describe('archive and remove a project', () => {
  it('archives a project and brings it back when something runs in it', async () => {
    await prompt(a, 's-a');
    const id = await idOf(a);
    expect((await post(`/api/projects/${id}/archive`, { archived: true })).status).toBe(200);
    let s = await state();
    expect(s.projects.find((p: any) => p.path === a).archived).toBe(true);
    // Its history is kept.
    expect(s.events.some((e: any) => e.project === a)).toBe(true);
    await prompt(a, 's-a');
    s = await state();
    expect(s.projects.find((p: any) => p.path === a).archived).toBeUndefined();
  });

  it('restores an archived project by hand', async () => {
    const id = await idOf(a);
    await post(`/api/projects/${id}/archive`, { archived: true });
    await post(`/api/projects/${id}/archive`, { archived: false });
    expect((await state()).projects.find((p: any) => p.path === a).archived).toBeUndefined();
  });

  it('removes a project and everything the dashboard knew about it, then it returns on new activity', async () => {
    await prompt(b, 's-b');
    const id = await idOf(b);
    expect((await post(`/api/projects/${id}/remove`, {})).status).toBe(200);
    let s = await state();
    expect(s.projects.map((p: any) => p.path)).toEqual([a]);
    expect(s.events.some((e: any) => e.project === b)).toBe(false);
    expect(s.sessions.some((x: any) => x.project === b)).toBe(false);
    expect(readFileSync(join(home, 'events.jsonl'), 'utf8')).not.toContain(b);
    // The other project is untouched, and so are b's own files.
    expect(s.events.some((e: any) => e.project === a)).toBe(true);
    expect(readFileSync(join(b, '.devcrew', 'board.json'), 'utf8')).toContain('cards');
    await prompt(b, 's-b2');
    s = await state();
    expect(s.projects.map((p: any) => p.path).sort()).toEqual([a, b].sort());
  });

  it('refuses requests that are not JSON (so other sites cannot post forms)', async () => {
    const id = await idOf(a);
    const r = await fetch(`${server.url}/api/projects/${id}/remove`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    expect(r.status).toBe(415);
  });
});
