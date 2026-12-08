import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createCard, getCard, readBoard } from '../src/board.js';
import { init, sync } from '../src/init.js';
import { canonicalRole, findRole, loadRoles } from '../src/roles.js';
import { AutoBoard } from '../src/server/autoboard.js';
import { Store } from '../src/server/store.js';
import { removeProject } from '../src/uninstall.js';
import { isolateHome, tempDir } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const read = (p: string) => readFileSync(p, 'utf8');
const sha1 = (t: string) => createHash('sha1').update(t).digest('hex');
/** intern.md as devcrew 0.1.0 to 0.7.x wrote it. */
const OLD_INTERN = "---\nid: intern\nname: intern\ntitle: Intern\nshort: INT\ncolor: \"#ff5fa2\"\ndescription: Intern. The main agent itself, when no team role is needed: answering questions, explaining code, small chores. Not a subagent.\nmain: true\nreadonly: false\nkiro_tools: [\"read\", \"web\", \"@devcrew\"]\n---\nThe **Intern** is how the dashboard shows the main agent working on its own: answering a question, explaining code, looking something up or doing a tiny chore, with no Product Owner, Tech Lead, Developer or QA involved.\n\nIt is not a subagent and is not generated into the editors. When real development starts (a feature, a fix that needs more than a line, a review), the main agent calls the team roles instead, and the board tracks the work.\n";

/** A project as an older devcrew left it: intern.md, no coordinator.md, templates.json knows intern.md. */
function oldProject(intern: string, known = OLD_INTERN): string {
  const p = tempDir();
  init(p, { mcp });
  const own = join(p, '.devcrew');
  rmSync(join(own, 'roles/coordinator.md'));
  writeFileSync(join(own, 'roles/intern.md'), intern);
  const state = JSON.parse(read(join(own, 'templates.json')));
  delete state['roles/coordinator.md'];
  state['roles/intern.md'] = sha1(known);
  writeFileSync(join(own, 'templates.json'), JSON.stringify(state));
  return p;
}
const state = (p: string) => JSON.parse(read(join(p, '.devcrew/templates.json')));
const mains = (p: string) => loadRoles(p).filter((r) => r.main).map((r) => r.id);

describe('Intern renamed to Coordinator', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('replaces an untouched intern.md with the coordinator template', () => {
    const p = oldProject(OLD_INTERN);
    const changes = sync(p, { mcp });
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
    expect(read(join(p, '.devcrew/roles/coordinator.md'))).toBe(read(join(__dirname, '../templates/roles/coordinator.md')));
    expect(changes.list.find((c) => c.file === '.devcrew/roles/intern.md')).toMatchObject({ result: 'removed', note: 'renamed to coordinator.md' });
    expect(state(p)['roles/intern.md']).toBe('deleted');
    expect(state(p)['roles/coordinator.md']).toBe(sha1(read(join(p, '.devcrew/roles/coordinator.md'))));
    expect(mains(p)).toEqual(['coordinator']);
    // A later sync neither brings intern.md back nor reports anything new for it.
    const again = sync(p, { mcp });
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
    expect(again.list.filter((c) => c.file.includes('roles/'))).toEqual([]);
  });

  it('knows the old template even without templates.json', () => {
    const p = oldProject(OLD_INTERN);
    rmSync(join(p, '.devcrew/templates.json'));
    sync(p, { mcp });
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
    expect(read(join(p, '.devcrew/roles/coordinator.md'))).toContain('title: Coordinator');
  });

  it('moves an edited intern.md, keeping its body and changing only id, name, title and short', () => {
    const edited = OLD_INTERN.replace('color: "#ff5fa2"', 'color: "#123456"') + '\nAlways answer in Portuguese.\n';
    const p = oldProject(edited);
    const changes = sync(p, { mcp });
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
    const moved = read(join(p, '.devcrew/roles/coordinator.md'));
    expect(moved).toContain('id: coordinator\nname: coordinator\ntitle: Coordinator\nshort: COO\ncolor: "#123456"\n');
    expect(moved).toContain('Always answer in Portuguese.');
    expect(moved.split('---\n').slice(2).join('---\n')).toBe(edited.split('---\n').slice(2).join('---\n'));
    expect(changes.list.find((c) => c.file === '.devcrew/roles/coordinator.md')?.note).toBe('renamed from intern.md, kept your edits');
    expect(mains(p)).toEqual(['coordinator']);
    expect(loadRoles(p).find((r) => r.main)).toMatchObject({ title: 'Coordinator', short: 'COO', color: '#123456' });
    // Your file from now on: a later sync keeps it.
    const again = sync(p, { mcp });
    expect(read(join(p, '.devcrew/roles/coordinator.md'))).toBe(moved);
    expect(again.list.find((c) => c.file === '.devcrew/roles/coordinator.md')?.note).toBe('kept your edits');
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
  });

  it('never leaves two main roles when both files are there', () => {
    const p = tempDir();
    init(p, { mcp });
    writeFileSync(join(p, '.devcrew/roles/intern.md'), OLD_INTERN + '\nmine\n');
    // Before sync, the dashboard already shows one Coordinator.
    expect(mains(p)).toEqual(['coordinator']);
    expect(loadRoles(p).filter((r) => r.id === 'coordinator')).toHaveLength(1);
    sync(p, { mcp });
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
    expect(read(join(p, '.devcrew/roles/intern.md.bak'))).toContain('mine');
    expect(mains(p)).toEqual(['coordinator']);
  });

  it('keeps the role deleted when you had deleted intern.md', () => {
    const p = oldProject(OLD_INTERN);
    rmSync(join(p, '.devcrew/roles/intern.md'));
    sync(p, { mcp });
    sync(p, { mcp });
    expect(existsSync(join(p, '.devcrew/roles/intern.md'))).toBe(false);
    expect(existsSync(join(p, '.devcrew/roles/coordinator.md'))).toBe(false);
  });

  it('removes agent files devcrew generated for intern and keeps yours', () => {
    const p = oldProject(OLD_INTERN);
    mkdirSync(join(p, '.claude/agents'), { recursive: true });
    writeFileSync(join(p, '.claude/agents/intern.md'), '---\nname: intern\n---\n<!-- generated by devcrew: edit .devcrew/roles/intern.md -->\n');
    writeFileSync(join(p, '.cursor/agents/intern.md'), 'my own intern agent\n');
    const changes = sync(p, { mcp });
    expect(existsSync(join(p, '.claude/agents/intern.md'))).toBe(false);
    expect(changes.list.find((c) => c.file === '.claude/agents/intern.md')?.result).toBe('removed');
    expect(read(join(p, '.cursor/agents/intern.md'))).toBe('my own intern agent\n');
    for (const dir of ['.claude/agents', '.cursor/agents', '.kiro/agents']) expect(existsSync(join(p, dir, 'coordinator.md'))).toBe(false);
  });

  it('resolves the role id intern to the coordinator', () => {
    const roles = loadRoles();
    expect(canonicalRole('intern')).toBe('coordinator');
    expect(canonicalRole('Intern')).toBe('coordinator');
    expect(canonicalRole('dev')).toBe('dev');
    expect(findRole(roles, 'intern')?.id).toBe('coordinator');
    // A project sync has not migrated yet still shows one Coordinator.
    const p = oldProject(OLD_INTERN);
    expect(loadRoles(p).filter((r) => r.main)).toMatchObject([{ id: 'coordinator', title: 'Coordinator', short: 'COO' }]);
    expect(findRole(loadRoles(p), 'coordinator')?.id).toBe('coordinator');
  });

  it('shows old events and cards with role intern as the coordinator', () => {
    const home = isolateHome();
    const p = tempDir();
    init(p, { mcp });
    writeFileSync(join(home, 'events.jsonl'), JSON.stringify({ id: 'x', at: Date.now(), source: 'claude', kind: 'prompt', title: 'hi', session: 's0', project: p, role: 'intern' }) + '\n');
    const store = new Store(home);
    store.load();
    expect(store.recentEvents().find((e) => e.id === 'x')?.role).toBe('coordinator');
    const auto = new AutoBoard();
    store.on('event', (e) => e.session && auto.handle(e, store.sessions.get(`${e.source}:${e.session}`)));
    const card = createCard(p, { title: 'Old work', status: 'doing', assignee: 'intern', session: 'claude:s1' });
    expect(readBoard(p).cards[0].assignee).toBe('coordinator');
    const claude = (data: Record<string, unknown>) => store.ingest({ tool: 'claude', projectDir: p, data: { session_id: 's1', cwd: p, ...data } });
    claude({ hook_event_name: 'UserPromptSubmit', prompt: 'go on' });
    claude({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: `${p}/a.js` } });
    claude({ hook_event_name: 'Stop' });
    // The main agent's card goes back to you at the end of the turn, as it did for the Intern.
    expect(getCard(p, card.id)).toMatchObject({ status: 'review', assignee: 'coordinator' });
  });

  it('uninstalls projects with either file', () => {
    for (const p of [oldProject(OLD_INTERN), (() => { const q = tempDir(); init(q, { mcp }); return q; })()]) {
      mkdirSync(join(p, '.claude/agents'), { recursive: true });
      writeFileSync(join(p, '.claude/agents/intern.md'), '<!-- generated by devcrew -->\n');
      removeProject(p);
      expect(existsSync(join(p, '.devcrew'))).toBe(false);
      expect(existsSync(join(p, '.claude/agents/intern.md'))).toBe(false);
    }
  });
});
