/**
 * A small front matter reader and writer for role files. It covers what role files use:
 * strings (quoted or not), booleans, numbers and inline arrays like ["a", "b"].
 */
export type FrontValue = string | number | boolean | string[];
export type Front = Record<string, FrontValue>;

export function parseFrontmatter(text: string): { data: Front; body: string } {
  const normalised = text.replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalised);
  if (!match) return { data: {}, body: normalised };
  const data: Front = {};
  for (const line of match[1].split('\n')) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    data[m[1]] = parseValue(m[2].trim());
  }
  return { data, body: normalised.slice(match[0].length) };
}

function parseValue(v: string): FrontValue {
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((s) => unquote(s.trim()));
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return unquote(v);
}

function unquote(v: string): string {
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1).replace(/\\"/g, '"');
  }
  return v;
}

export function stringifyFrontmatter(data: Record<string, FrontValue | undefined>, body: string): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    lines.push(`${k}: ${formatValue(v)}`);
  }
  lines.push('---', '');
  return lines.join('\n') + body.replace(/^\n+/, '');
}

function formatValue(v: FrontValue): string {
  if (Array.isArray(v)) return `[${v.map((s) => JSON.stringify(s)).join(', ')}]`;
  if (typeof v === 'string') return /^[\w ./@-]*$/.test(v) && !/^(true|false|\d+)$/.test(v) && !v.includes(': ') ? v : JSON.stringify(v);
  return String(v);
}
