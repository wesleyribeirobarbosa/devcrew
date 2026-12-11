import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { CrewEvent } from './server/normalize.js';

const MAX_BYTES = 2 * 1024 * 1024;

/** Tail of another home's event log for read-only hub activity. */
export function readRecentEventsAt(home: string, limit = 200): CrewEvent[] {
  const file = join(home, 'events.jsonl');
  try {
    if (!existsSync(file)) return [];
    const size = statSync(file).size;
    const start = Math.max(0, size - MAX_BYTES);
    const buf = readFileSync(file);
    const chunk = buf.subarray(start).toString('utf8');
    const lines = chunk.split('\n').filter(Boolean);
    const out: CrewEvent[] = [];
    for (const line of lines.slice(-limit * 2)) {
      try {
        out.push(JSON.parse(line) as CrewEvent);
      } catch {}
    }
    return out.slice(-limit);
  } catch {
    return [];
  }
}