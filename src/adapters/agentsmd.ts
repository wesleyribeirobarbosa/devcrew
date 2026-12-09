import { join } from 'node:path';
import { type Changes, MARKER, upsertBlock } from '../files.js';
/** Codex stops reading AGENTS.md at 32 KiB (project_doc_max_bytes); the team block should leave room for the user's own text. */
export const AGENTS_MD_WARN_BYTES = 20 * 1024;
const done = new WeakMap<Changes, Set<string>>();
/** The block devcrew keeps in AGENTS.md: the team instructions, inlined (Codex and Antigravity have no file import). */
export function agentsMdBlock(team: string): string {
  return `<!-- ${MARKER}: edit .devcrew/TEAM.md and run \`devcrew sync\` -->\n\n${team.trim()}`;
}
/**
 * Puts the team instructions in `<project>/AGENTS.md` as a marked block (the user's own text stays).
 * Codex and Antigravity both read AGENTS.md, so every adapter that needs it calls this: the block is
 * written once per sync, however many adapters ask.
 */
export function syncAgentsMd(changes: Changes, project: string, team: string) {
  const seen = done.get(changes) ?? new Set<string>();
  done.set(changes, seen);
  if (seen.has(project)) return;
  seen.add(project);
  const block = agentsMdBlock(team);
  const bytes = Buffer.byteLength(block);
  const note = bytes > AGENTS_MD_WARN_BYTES ? `the devcrew block is ${Math.round(bytes / 1024)} KB; Codex reads at most 32 KiB of AGENTS.md, so shorten .devcrew/TEAM.md` : undefined;
  upsertBlock(changes, join(project, 'AGENTS.md'), block, note);
}
