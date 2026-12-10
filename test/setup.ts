// Every test runs with temp user folders, so nothing touches the real ~/.devcrew, ~/.cursor or ~/.claude.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useLocaleStrings } from '../web/js/i18n.js';

const base = mkdtempSync(join(tmpdir(), 'devcrew-test-'));
process.env.DEVCREW_HOME ??= join(base, 'devcrew');
process.env.DEVCREW_CURSOR_HOME ??= join(base, 'cursor');
process.env.DEVCREW_CLAUDE_HOME ??= join(base, 'claude');
process.env.DEVCREW_CODEX_HOME ??= join(base, 'codex');
process.env.DEVCREW_EDITORS_DIR ??= join(base, 'editors');
// Antigravity's global files (and, as long as this is set, only these: never a Windows profile under /mnt/c).
process.env.DEVCREW_GEMINI_HOME ??= join(base, 'gemini');
process.env.DEVCREW_NO_AUTOSTART = "1";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
useLocaleStrings('en', JSON.parse(readFileSync(join(repoRoot, 'web', 'locales', 'en.json'), 'utf8')));
