import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { init } from '../src/init.js';
import { loadRoles } from '../src/roles.js';
import { RoleError, deleteRole, listRoleFiles, saveRole, syncRoles } from '../src/server/rolesapi.js';
import { tempDir } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const role = { title: 'Copywriter', short: 'cw', color: '#ff8a3d', description: 'Writes product copy.', modelLevel: 'light', readonly: true, kiroTools: ['read', 'write', 'web'], prompt: 'You write copy.' };

describe('Settings > Roles', () => {
  it('ships the designer and lists every role file', () => {
    const p = tempDir();
    init(p, { mcp });
    const ids = listRoleFiles(p).map((r) => r.id);
    expect(ids).toContain('designer');
    expect(readFileSync(join(p, '.devcrew', 'TEAM.md'), 'utf8')).toContain('`designer`');
  });
  it('creates, edits, syncs and deletes a role', () => {
    const p = tempDir();
    init(p, { mcp });
    const r = saveRole(p, 'copywriter', role);
    expect(r).toMatchObject({ id: 'copywriter', short: 'CW', readonly: true, modelLevel: 'light' });
    expect(r.kiroTools).not.toContain('write'); // read-only roles never get write
    expect(loadRoles(p).some((x) => x.id === 'copywriter')).toBe(true);
    saveRole(p, 'copywriter', { ...role, title: 'Copy editor' });
    expect(listRoleFiles(p).find((x) => x.id === 'copywriter')?.title).toBe('Copy editor');
    const out = syncRoles(p);
    expect(existsSync(join(p, '.claude', 'agents', 'copywriter.md'))).toBe(true);
    expect(out.changes.length).toBeGreaterThan(0);
    deleteRole(p, 'copywriter');
    expect(existsSync(join(p, '.devcrew', 'roles', 'copywriter.md'))).toBe(false);
  });
  it('refuses bad input and the Coordinator delete', () => {
    const p = tempDir();
    init(p, { mcp });
    expect(() => saveRole(p, '../x', role)).toThrow(RoleError);
    expect(() => saveRole(p, 'x', { ...role, color: 'red;position:fixed' })).toThrow(RoleError);
    expect(() => saveRole(p, 'x', { ...role, description: '' })).toThrow(RoleError);
    expect(() => saveRole(p, 'x', { ...role, kiroTools: ['rm'] })).toThrow(RoleError);
    expect(() => deleteRole(p, 'coordinator')).toThrow(RoleError);
  });
});
