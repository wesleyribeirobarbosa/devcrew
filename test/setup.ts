// Every test runs with temp user folders, so nothing touches the real ~/.devcrew, ~/.cursor or ~/.claude.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = mkdtempSync(join(tmpdir(), 'devcrew-test-'));
process.env.DEVCREW_HOME ??= join(base, 'devcrew');
process.env.DEVCREW_CURSOR_HOME ??= join(base, 'cursor');
process.env.DEVCREW_CLAUDE_HOME ??= join(base, 'claude');
process.env.DEVCREW_EDITORS_DIR ??= join(base, 'editors');
process.env.DEVCREW_NO_AUTOSTART = "1";
