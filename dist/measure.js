import { agentsMdBlock } from './adapters/agentsmd.js';
import { cursorRule } from './adapters/cursor.js';
import { kiroSteering } from './adapters/kiro.js';
/** Rough token estimate: bytes / 4. */
export const estimateTokens = (bytes) => Math.ceil(bytes / 4);
const size = (name, text) => {
    const bytes = Buffer.byteLength(text);
    return { name, bytes, tokens: estimateTokens(bytes) };
};
/**
 * What devcrew keeps loaded in every session (TEAM.md and the generated rules) and what each role costs
 * when it is called. `warnings` names rules that may reach the editor twice.
 */
export function measureTeam(roles, team, tools) {
    const rules = [];
    if (tools.includes('claude'))
        rules.push(size('CLAUDE.md (imports TEAM.md)', team));
    if (tools.includes('cursor'))
        rules.push(size('.cursor/rules/devcrew.mdc', cursorRule(team)));
    if (tools.includes('kiro'))
        rules.push(size('.kiro/steering/devcrew.md', kiroSteering(team)));
    const agentsMd = tools.includes('codex') || tools.includes('antigravity');
    if (agentsMd)
        rules.push(size('AGENTS.md (devcrew block)', agentsMdBlock(team)));
    const warnings = [];
    // Not confirmed for these editors: they have their own rule file and the project also has AGENTS.md. If they read both, the team text loads twice.
    if (agentsMd)
        for (const [tool, file] of [['cursor', '.cursor/rules/devcrew.mdc'], ['kiro', '.kiro/steering/devcrew.md']])
            if (tools.includes(tool))
                warnings.push(`${file} and AGENTS.md carry the same team text: if ${tool} reads both, it loads twice (~${estimateTokens(Buffer.byteLength(agentsMdBlock(team)))} tokens extra).`);
    return { team: size('.devcrew/TEAM.md', team), rules, roles: roles.map((r) => size(r.id, r.prompt)), warnings };
}
/** The lines `devcrew sync` prints. */
export function formatSizes(s) {
    const kb = (z) => `${z.bytes} B (~${z.tokens} tokens)`;
    return [
        `Team text: TEAM.md ${kb(s.team)}`,
        ...s.rules.map((r) => `  loaded by an editor: ${r.name} ${kb(r)}`),
        `Roles (only when called): ${s.roles.map((r) => `${r.name} ~${r.tokens}`).join(', ')} tokens`,
        ...s.warnings.map((w) => `! ${w}`),
    ];
}
