import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Rough token estimator (~4 chars per token for English/code, ~1.8 for CJK).
 */
export function estimateTokens(text) {
  if (!text) return 0;
  const str = typeof text === 'string' ? text : JSON.stringify(text);
  if (!str) return 0;
  let cjk = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
  }
  const nonCjk = str.length - cjk;
  return Math.max(1, Math.round(nonCjk / 4 + cjk / 1.7));
}

function safeReadJsonl(filePath, maxLines = 4000) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split('\n');
    const records = [];
    for (let i = 0; i < Math.min(lines.length, maxLines); i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        // skip malformed line
      }
    }
    return records;
  } catch {
    return [];
  }
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part?.text) return part.text;
        if (part?.thinking) return part.thinking;
        if (part?.content) return extractTextFromContent(part.content);
        if (part?.input) return JSON.stringify(part.input);
        return JSON.stringify(part);
      })
      .join('\n');
  }
  if (content && typeof content === 'object') {
    return JSON.stringify(content);
  }
  return '';
}

function detectSource(filePath, records) {
  const lower = filePath.toLowerCase();
  if (lower.includes('.claude')) return 'claude-code';
  if (lower.includes('.codex')) return 'codex';
  if (lower.includes('antigravity') || lower.includes('.gemini')) return 'antigravity';
  if (lower.includes('cursor')) return 'cursor';
  // Heuristic from record shape
  const sample = records[0] || {};
  if (sample.type === 'user' || sample.type === 'assistant' || sample.sessionId) return 'claude-code';
  if (sample.role) return 'generic';
  return 'generic';
}

/**
 * Normalizes any JSONL transcript into a uniform list of events:
 * { turn, category, label, tokens, chars, fileRef?, toolName?, timestamp?, snippet }
 * Categories: 'system_mcp' | 'user' | 'assistant' | 'thinking' | 'tool_call' | 'tool_output' | 'file_read'
 */
export function parseTranscriptFile(filePath) {
  const stat = fs.statSync(filePath);
  const records = safeReadJsonl(filePath);
  const source = detectSource(filePath, records);
  const events = [];
  let turn = 0;
  let reportedInputTokens = 0;
  let reportedOutputTokens = 0;
  let reportedCacheRead = 0;
  let model = 'unknown';

  for (const rec of records) {
    const ts = rec.timestamp || rec.created_at || rec.time || null;

    // Extract usage metadata if present (Claude Code / OpenAI / Anthropic style)
    const usage = rec.message?.usage || rec.usage || rec.metadata?.usage;
    if (usage) {
      reportedInputTokens += usage.input_tokens || usage.prompt_tokens || 0;
      reportedOutputTokens += usage.output_tokens || usage.completion_tokens || 0;
      reportedCacheRead += usage.cache_read_input_tokens || usage.cached_tokens || 0;
    }
    if (rec.message?.model) model = rec.message.model;
    else if (rec.model) model = rec.model;

    // Handle Claude Code / Anthropic message blocks
    const role = rec.message?.role || rec.role || rec.type;
    const content = rec.message?.content ?? rec.content ?? rec.text ?? rec.payload;

    if (role === 'system' || rec.type === 'system' || rec.type === 'init') {
      const txt = extractTextFromContent(content || rec);
      const tokens = estimateTokens(txt);
      const isMcp = /mcp|tool_definitions|tools|schema/i.test(txt);
      events.push({
        turn,
        category: 'system_mcp',
        label: isMcp ? 'System + MCP Tool Schemas' : 'System Instructions',
        tokens,
        chars: txt.length,
        timestamp: ts,
        snippet: txt.slice(0, 180),
      });
      continue;
    }

    if (role === 'user') {
      // Check if it contains tool_result blocks (Claude Code stores tool_result inside user messages)
      if (Array.isArray(content)) {
        let hasUserText = false;
        for (const block of content) {
          if (block?.type === 'tool_result') {
            const outTxt = extractTextFromContent(block.content);
            const tokens = estimateTokens(outTxt);
            const toolLabel = block.tool_use_id ? `tool_result (${block.tool_use_id.slice(-6)})` : 'tool_result';
            const isFile = looksLikeFileContent(outTxt);
            events.push({
              turn,
              category: isFile ? 'file_read' : 'tool_output',
              label: isFile ? `File Read Output` : toolLabel,
              tokens,
              chars: outTxt.length,
              toolName: block.name || 'tool_result',
              timestamp: ts,
              snippet: outTxt.slice(0, 180),
            });
          } else {
            const txt = extractTextFromContent(block);
            if (txt.trim()) {
              hasUserText = true;
              turn++;
              events.push({
                turn,
                category: 'user',
                label: `User Prompt #${turn}`,
                tokens: estimateTokens(txt),
                chars: txt.length,
                timestamp: ts,
                snippet: txt.slice(0, 180),
              });
            }
          }
        }
        if (!hasUserText && events.length === 0) turn++;
      } else {
        turn++;
        const txt = extractTextFromContent(content);
        events.push({
          turn,
          category: 'user',
          label: `User Prompt #${turn}`,
          tokens: estimateTokens(txt),
          chars: txt.length,
          timestamp: ts,
          snippet: txt.slice(0, 180),
        });
      }
      continue;
    }

    if (role === 'assistant') {
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'thinking') {
            const txt = block.thinking || block.text || '';
            events.push({
              turn,
              category: 'thinking',
              label: 'Reasoning / Thinking',
              tokens: estimateTokens(txt),
              chars: txt.length,
              timestamp: ts,
              snippet: txt.slice(0, 180),
            });
          } else if (block?.type === 'tool_use' || block?.type === 'function_call') {
            const name = block.name || 'tool';
            const inputStr = JSON.stringify(block.input || block.arguments || {});
            const fileRef = extractFileRef(block.input || block.arguments);
            const isMcpTool = name.startsWith('mcp__') || name.includes('mcp');
            events.push({
              turn,
              category: isMcpTool ? 'system_mcp' : 'tool_call',
              label: fileRef ? `${name} (${path.basename(fileRef)})` : `Tool Call: ${name}`,
              tokens: estimateTokens(inputStr) + 12,
              chars: inputStr.length,
              toolName: name,
              fileRef,
              timestamp: ts,
              snippet: inputStr.slice(0, 180),
            });
          } else {
            const txt = extractTextFromContent(block);
            if (txt.trim()) {
              events.push({
                turn,
                category: 'assistant',
                label: 'Assistant Response',
                tokens: estimateTokens(txt),
                chars: txt.length,
                timestamp: ts,
                snippet: txt.slice(0, 180),
              });
            }
          }
        }
      } else {
        const txt = extractTextFromContent(content);
        if (txt.trim()) {
          events.push({
            turn,
            category: 'assistant',
            label: 'Assistant Response',
            tokens: estimateTokens(txt),
            chars: txt.length,
            timestamp: ts,
            snippet: txt.slice(0, 180),
          });
        }
      }
      continue;
    }

    if (role === 'tool' || rec.type === 'tool_output' || rec.type === 'function_call_output') {
      const txt = extractTextFromContent(content || rec.output);
      const fileRef = extractFileRef(rec);
      const isFile = Boolean(fileRef) || looksLikeFileContent(txt);
      events.push({
        turn,
        category: isFile ? 'file_read' : 'tool_output',
        label: fileRef ? `Read: ${path.basename(fileRef)}` : `Tool Output (${rec.name || 'exec'})`,
        tokens: estimateTokens(txt),
        chars: txt.length,
        toolName: rec.name || 'tool',
        fileRef,
        timestamp: ts,
        snippet: txt.slice(0, 180),
      });
    }
  }

  // Link fileRef from preceding read_file/Read tool_call to immediate next file_read/tool_output
  for (let i = 1; i < events.length; i++) {
    const prev = events[i - 1];
    const curr = events[i];
    if (
      (curr.category === 'file_read' || curr.category === 'tool_output') &&
      !curr.fileRef &&
      prev.fileRef &&
      /read|view|cat|open|file/i.test(prev.toolName || '')
    ) {
      curr.fileRef = prev.fileRef;
      curr.category = 'file_read';
      curr.label = `Read: ${path.basename(prev.fileRef)}`;
    }
  }

  return {
    id: Buffer.from(filePath).toString('base64url').slice(-12),
    name: path.basename(filePath, path.extname(filePath)),
    filePath,
    source,
    model,
    modifiedAt: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    reportedUsage: {
      inputTokens: reportedInputTokens,
      outputTokens: reportedOutputTokens,
      cacheReadTokens: reportedCacheRead,
    },
    events,
  };
}

function extractFileRef(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const candidate =
    obj.file_path || obj.path || obj.Path || obj.filepath || obj.filename || obj.target_file;
  if (typeof candidate === 'string' && candidate.length < 300) return candidate;
  return null;
}

function looksLikeFileContent(text) {
  if (!text || text.length < 200) return false;
  return /^(\s*\d+[:|→\t]|Showing lines \d+|import |export |def |class |function |#include)/m.test(
    text.slice(0, 400)
  );
}

function walkJsonl(dir, maxDepth = 4, results = []) {
  if (maxDepth < 0 || !fs.existsSync(dir)) return results;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walkJsonl(full, maxDepth - 1, results);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const st = fs.statSync(full);
        if (st.size > 300) {
          results.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
        }
      } catch {
        // ignore
      }
    }
  }
  return results;
}

/**
 * Auto-discovers recent coding-agent transcripts on the local machine.
 */
export function discoverLocalSessions(limit = 15) {
  const home = os.homedir();
  const roots = [
    path.join(home, '.claude', 'projects'),
    path.join(home, '.codex', 'sessions'),
    path.join(home, '.gemini', 'antigravity-cli', 'brain'),
  ];

  const found = [];
  for (const root of roots) {
    walkJsonl(root, 4, found);
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const sessions = [];
  for (const item of found.slice(0, limit)) {
    try {
      const parsed = parseTranscriptFile(item.path);
      if (parsed.events.length > 0) sessions.push(parsed);
    } catch {
      // ignore unparseable files
    }
  }
  return sessions;
}

/**
 * Generates realistic demo sessions so anyone can explore Context-Xray immediately.
 */
export function buildDemoSessions() {
  const now = new Date();
  const iso = (minsAgo) => new Date(now.getTime() - minsAgo * 60000).toISOString();

  const session1 = {
    id: 'demo-claude-auth',
    name: 'refactor-oauth-middleware (Claude Code)',
    filePath: '~/.claude/projects/webapp/refactor-oauth-middleware.jsonl',
    source: 'claude-code',
    model: 'claude-sonnet-4-6',
    modifiedAt: iso(12),
    sizeBytes: 412890,
    reportedUsage: { inputTokens: 164200, outputTokens: 18900, cacheReadTokens: 89400 },
    events: [
      { turn: 0, category: 'system_mcp', label: 'System Prompt + CLAUDE.md (480 lines)', tokens: 4200, chars: 16800, snippet: 'You are Claude Code... # Project Guidelines...' },
      { turn: 0, category: 'system_mcp', label: 'MCP Schema: github (42 tools)', tokens: 16800, chars: 67200, toolName: 'mcp__github', snippet: '{"tools": [{"name": "create_pull_request", ...}]}' },
      { turn: 0, category: 'system_mcp', label: 'MCP Schema: playwright (28 tools)', tokens: 11400, chars: 45600, toolName: 'mcp__playwright', snippet: '{"tools": [{"name": "browser_navigate", ...}]}' },
      { turn: 0, category: 'system_mcp', label: 'MCP Schema: postgres + linear (34 tools)', tokens: 13200, chars: 52800, toolName: 'mcp__postgres', snippet: '{"tools": [{"name": "query_database", ...}]}' },
      { turn: 1, category: 'user', label: 'User Prompt #1', tokens: 185, chars: 740, snippet: 'Refactor our OAuth callback middleware to support PKCE and fix the session race condition.' },
      { turn: 1, category: 'thinking', label: 'Reasoning / Thinking', tokens: 1420, chars: 5680, snippet: 'Let me inspect the auth middleware and test suite first...' },
      { turn: 1, category: 'file_read', label: 'Read: authMiddleware.ts', fileRef: 'src/server/authMiddleware.ts', tokens: 6850, chars: 27400, toolName: 'Read', snippet: 'import { verifyJwt } from "./jwt"...' },
      { turn: 1, category: 'file_read', label: 'Read: package-lock.json (accidental!)', fileRef: 'package-lock.json', tokens: 24600, chars: 98400, toolName: 'Read', snippet: '{"name": "webapp", "lockfileVersion": 3, "packages": {...' },
      { turn: 1, category: 'assistant', label: 'Assistant Response', tokens: 1320, chars: 5280, snippet: 'I found the race condition in `handleCallback`...' },
      { turn: 2, category: 'user', label: 'User Prompt #2', tokens: 110, chars: 440, snippet: 'Run the auth tests and fix any failures.' },
      { turn: 2, category: 'tool_output', label: 'Bash: npm test (full verbose log)', tokens: 15800, chars: 63200, toolName: 'Bash', snippet: 'FAIL src/server/auth.test.ts ... (412 lines of stack traces + webpack logs)' },
      { turn: 2, category: 'file_read', label: 'Read: authMiddleware.ts', fileRef: 'src/server/authMiddleware.ts', tokens: 6850, chars: 27400, toolName: 'Read', snippet: 'import { verifyJwt } from "./jwt"...' },
      { turn: 2, category: 'thinking', label: 'Reasoning / Thinking', tokens: 2890, chars: 11560, snippet: 'The mock cookie jar was not resetting between tests...' },
      { turn: 2, category: 'assistant', label: 'Assistant Response', tokens: 2100, chars: 8400, snippet: 'Updated `authMiddleware.ts` with atomic PKCE state verification.' },
      { turn: 3, category: 'user', label: 'User Prompt #3', tokens: 95, chars: 380, snippet: 'Re-run tests and double-check edge cases.' },
      { turn: 3, category: 'file_read', label: 'Read: authMiddleware.ts', fileRef: 'src/server/authMiddleware.ts', tokens: 6850, chars: 27400, toolName: 'Read', snippet: 'import { verifyJwt } from "./jwt"...' },
      { turn: 3, category: 'tool_output', label: 'Bash: npm test (full verbose log)', tokens: 14100, chars: 56400, toolName: 'Bash', snippet: 'PASS src/server/auth.test.ts (18 passed)' },
      { turn: 3, category: 'assistant', label: 'Assistant Response', tokens: 1450, chars: 5800, snippet: 'All 18 auth tests pass. Summary of changes...' },
    ],
  };

  const session2 = {
    id: 'demo-codex-perf',
    name: 'optimize-sql-pipeline (Codex CLI)',
    filePath: '~/.codex/sessions/2026-12-08/optimize-sql-pipeline.jsonl',
    source: 'codex',
    model: 'gpt-5.2-codex',
    modifiedAt: iso(95),
    sizeBytes: 188420,
    reportedUsage: { inputTokens: 61500, outputTokens: 9400, cacheReadTokens: 32000 },
    events: [
      { turn: 0, category: 'system_mcp', label: 'System + AGENTS.md', tokens: 2400, chars: 9600, snippet: 'Codex CLI system instructions...' },
      { turn: 0, category: 'system_mcp', label: 'MCP Schema: datadog (18 tools)', tokens: 7100, chars: 28400, toolName: 'mcp__datadog', snippet: '{"tools": [...]}' },
      { turn: 1, category: 'user', label: 'User Prompt #1', tokens: 140, chars: 560, snippet: 'Profile the slow analytics rollup query in analytics/rollup.sql.' },
      { turn: 1, category: 'file_read', label: 'Read: rollup.sql', fileRef: 'analytics/rollup.sql', tokens: 3200, chars: 12800, toolName: 'read_file', snippet: 'WITH daily_events AS (SELECT ...' },
      { turn: 1, category: 'tool_output', label: 'EXPLAIN ANALYZE output', tokens: 8900, chars: 35600, toolName: 'shell', snippet: 'HashAggregate (cost=482190.12..512900.44 ...)' },
      { turn: 1, category: 'assistant', label: 'Assistant Response', tokens: 1950, chars: 7800, snippet: 'Adding a composite index on (tenant_id, created_at) cuts scan by 94%.' },
      { turn: 2, category: 'user', label: 'User Prompt #2', tokens: 80, chars: 320, snippet: 'Write the migration and benchmark before/after.' },
      { turn: 2, category: 'file_read', label: 'Read: rollup.sql', fileRef: 'analytics/rollup.sql', tokens: 3200, chars: 12800, toolName: 'read_file', snippet: 'WITH daily_events AS (SELECT ...' },
      { turn: 2, category: 'tool_output', label: 'Benchmark output', tokens: 2400, chars: 9600, toolName: 'shell', snippet: 'Before: 4.82s | After: 0.19s (25.3x faster)' },
      { turn: 2, category: 'assistant', label: 'Assistant Response', tokens: 1120, chars: 4480, snippet: 'Migration created and verified.' },
    ],
  };

  return [session1, session2];
}
