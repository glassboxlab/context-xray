/**
 * Two hand-written sample sessions, so anyone can explore context-xray
 * without local transcripts (`--demo`). They contain no usage records, so
 * every number in the demo report is an estimate, as it would be for a
 * transcript without usage data.
 */
export function buildDemoSessions(now = new Date()) {
  const iso = (minsAgo) => new Date(now.getTime() - minsAgo * 60000).toISOString();

  const claude = demoSession({
    id: 'demo-claude-auth',
    name: 'refactor-oauth-middleware (Claude Code)',
    project: 'webapp',
    filePath: '~/.claude/projects/webapp/refactor-oauth-middleware.jsonl',
    source: 'claude-code',
    model: 'claude-sonnet-4-6',
    modifiedAt: iso(12),
    sizeBytes: 412890,
    events: [
      sys('System prompt + CLAUDE.md (480 lines)', 4200, 'You are Claude Code... # Project Guidelines...'),
      sys('MCP server: github (42 tools)', 16800, '{"tools": [{"name": "create_pull_request", ...}]}', 'github'),
      sys('MCP server: playwright (28 tools)', 11400, '{"tools": [{"name": "browser_navigate", ...}]}', 'playwright'),
      sys('MCP server: postgres (34 tools)', 13200, '{"tools": [{"name": "query_database", ...}]}', 'postgres'),
      user(1, 185, 'Refactor our OAuth callback middleware to support PKCE and fix the session race condition.'),
      ev(1, 'thinking', 'Thinking', 1420, 'Let me inspect the auth middleware and test suite first...'),
      read(1, 'src/server/authMiddleware.ts', 6850, 'import { verifyJwt } from "./jwt"...'),
      read(1, 'package-lock.json', 24600, '{"name": "webapp", "lockfileVersion": 3, "packages": {...'),
      ev(1, 'assistant', 'Assistant reply', 1320, 'I found the race condition in `handleCallback`...'),
      user(2, 110, 'Run the auth tests and fix any failures.'),
      bash(2, 'npm test', 15800, 'FAIL src/server/auth.test.ts ... (412 lines of stack traces + webpack logs)'),
      read(2, 'src/server/authMiddleware.ts', 6850, 'import { verifyJwt } from "./jwt"...'),
      ev(2, 'thinking', 'Thinking', 2890, 'The mock cookie jar was not resetting between tests...'),
      edit(2, 'src/server/authMiddleware.ts', 900),
      ev(2, 'assistant', 'Assistant reply', 2100, 'Updated `authMiddleware.ts` with atomic PKCE state verification.'),
      user(3, 95, 'Re-run tests, double-check edge cases, and open a PR.'),
      read(3, 'src/server/authMiddleware.ts', 6850, 'import { verifyJwt } from "./jwt"...'),
      read(3, 'src/server/authMiddleware.ts', 6850, 'import { verifyJwt } from "./jwt"...'),
      bash(3, 'npm test', 14100, 'PASS src/server/auth.test.ts (18 passed)'),
      mcp(3, 'mcp__github__create_pull_request', 'github', 240, '{"title": "Add PKCE to OAuth callback"}'),
      ev(3, 'assistant', 'Assistant reply', 1450, 'All 18 auth tests pass. Opened PR #412. Summary of changes...'),
    ],
  });

  const codex = demoSession({
    id: 'demo-codex-perf',
    name: 'optimize-sql-pipeline (Codex CLI)',
    project: 'analytics',
    filePath: '~/.codex/sessions/2026/12/08/rollout-optimize-sql-pipeline.jsonl',
    source: 'codex',
    model: 'gpt-5.2-codex',
    modifiedAt: iso(95),
    sizeBytes: 188420,
    events: [
      sys('Base instructions + AGENTS.md', 2400, 'Codex CLI system instructions...'),
      sys('MCP server: datadog (18 tools)', 7100, '{"tools": [...]}', 'datadog'),
      user(1, 140, 'Profile the slow analytics rollup query in analytics/rollup.sql.'),
      read(1, 'analytics/rollup.sql', 3200, 'WITH daily_events AS (SELECT ...', 'shell'),
      bash(1, 'psql -c "EXPLAIN ANALYZE ..."', 8900, 'HashAggregate (cost=482190.12..512900.44 ...)', 'shell'),
      ev(1, 'assistant', 'Assistant reply', 1950, 'Adding a composite index on (tenant_id, created_at) cuts scan by 94%.'),
      user(2, 80, 'Write the migration and benchmark before/after.'),
      read(2, 'analytics/rollup.sql', 3200, 'WITH daily_events AS (SELECT ...', 'shell'),
      bash(2, './bench.sh', 2400, 'Before: 4.82s | After: 0.19s (25.3x faster)', 'shell'),
      ev(2, 'assistant', 'Assistant reply', 1120, 'Migration created and verified.'),
    ],
  });

  return [claude, codex];
}

function demoSession(s) {
  let seq = 0;
  const events = [];
  for (const e of s.events) for (const x of Array.isArray(e) ? e : [e]) events.push({ seq: x.turn === 0 && x.category === 'system_mcp' ? -1 : seq++, ...x });
  return {
    ...s,
    title: s.name,
    isDemo: true,
    events,
    calls: [],
    compactions: [],
    toolSchemas: null,
    contextWindow: null,
    reportedUsage: { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  };
}

const sys = (label, tokens, snippet, mcpServer) => ({
  turn: 0, category: 'system_mcp', label, tokens, chars: tokens * 4, snippet, ...(mcpServer ? { mcpServer } : {}),
});
const user = (turn, tokens, snippet) => ({ turn, category: 'user', label: `User prompt #${turn}`, tokens, chars: tokens * 4, snippet });
const ev = (turn, category, label, tokens, snippet) => ({ turn, category, label, tokens, chars: tokens * 4, snippet });

function read(turn, file, tokens, snippet, tool = 'Read') {
  const name = file.split('/').pop();
  return [
    { turn, category: 'tool_call', label: `${tool} ${name}`, tokens: 30, chars: 120, toolName: tool, fileRef: file, snippet: `{"file_path": "${file}"}` },
    { turn, category: 'file_read', label: `Read ${name}`, tokens, chars: tokens * 4, toolName: tool, fileRef: file, readKey: file, snippet },
  ];
}

function bash(turn, cmd, tokens, snippet, tool = 'Bash') {
  return [
    { turn, category: 'tool_call', label: `${tool}: ${cmd}`, tokens: 25, chars: 100, toolName: tool, snippet: `{"command": "${cmd.replace(/"/g, '\\"')}"}` },
    { turn, category: 'tool_output', label: `${tool} output: ${cmd}`, tokens, chars: tokens * 4, toolName: tool, snippet },
  ];
}

function edit(turn, file, tokens) {
  return { turn, category: 'tool_call', label: `Edit ${file.split('/').pop()}`, tokens, chars: tokens * 4, toolName: 'Edit', fileRef: file, writesFile: file, snippet: '{"old_string": "...", "new_string": "..."}' };
}

function mcp(turn, name, server, tokens, snippet) {
  return { turn, category: 'tool_call', label: name, tokens, chars: tokens * 4, toolName: name, mcpServer: server, snippet };
}
