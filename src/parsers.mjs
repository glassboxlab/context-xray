import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJsonl } from './jsonl.mjs';
import { SessionBuilder } from './session.mjs';
import { createClaudeParser, looksLikeClaude } from './formats/claude.mjs';
import { createCodexParser, looksLikeCodex } from './formats/codex.mjs';
import { createAntigravityParser, looksLikeAntigravity } from './formats/antigravity.mjs';
import { createGenericParser } from './formats/generic.mjs';

export { estimateTokens } from './tokens.mjs';
export { buildDemoSessions } from './demo.mjs';

const SNIFF_LIMIT = 200;

function sourceFromRecord(rec) {
  if (looksLikeCodex(rec)) return 'codex';
  if (looksLikeAntigravity(rec)) return 'antigravity';
  if (looksLikeClaude(rec)) return 'claude-code';
  return null;
}

function sourceFromPath(filePath) {
  const p = filePath.split(path.sep).join('/').toLowerCase();
  if (p.includes('/.claude/')) return 'claude-code';
  if (p.includes('/.codex/')) return 'codex';
  if (p.includes('antigravity') || p.includes('/.gemini/')) return 'antigravity';
  return 'generic';
}

function isSubagentPath(filePath) {
  return /[\\/]subagents[\\/]/.test(filePath);
}

function createParser(source, b, filePath) {
  if (source === 'claude-code') return createClaudeParser(b, { isSubagent: isSubagentPath(filePath) });
  if (source === 'codex') return createCodexParser(b);
  if (source === 'antigravity') return createAntigravityParser(b);
  return createGenericParser(b);
}

/**
 * Parses one transcript file into a normalized session. The format is
 * detected from the records themselves (so a copied or renamed transcript
 * still parses), falling back to the file's location.
 */
export function parseTranscriptFile(filePath) {
  const stat = fs.statSync(filePath);
  let builder = null;
  let onRecord = null;
  const buffered = [];

  const start = (source) => {
    builder = new SessionBuilder(source);
    onRecord = createParser(source, builder, filePath);
    for (const r of buffered) onRecord(r);
    buffered.length = 0;
  };

  const parseStats = readJsonl(filePath, (rec) => {
    if (onRecord) {
      onRecord(rec);
      return;
    }
    const source = sourceFromRecord(rec);
    buffered.push(rec);
    if (source) start(source);
    else if (buffered.length >= SNIFF_LIMIT) start(sourceFromPath(filePath));
  });
  if (!onRecord) start(sourceFromPath(filePath));

  const session = builder.finish({
    id: crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 12),
    filePath,
    modifiedAt: stat.mtime.toISOString(),
    sizeBytes: stat.size,
    isSubagent: isSubagentPath(filePath),
    parseStats,
  });
  session.name = cleanTitle(session.title) || session.firstPrompt || sessionNameFromPath(filePath);
  if (session.isSubagent) session.name = `[subagent] ${session.name}`;
  addFixedOverhead(session);
  session.reportedUsage = usageTotals(session.calls);
  return session;
}

function sessionNameFromPath(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  // Antigravity keeps every conversation in brain/<id>/.system_generated/logs/transcript*.jsonl
  const m = filePath.split(path.sep).join('/').match(/\/brain\/([^/]+)\//);
  if (m && /^transcript/.test(base)) return `antigravity ${m[1].slice(0, 8)}`;
  return base;
}

function cleanTitle(t) {
  if (typeof t !== 'string') return null;
  const s = t.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 100) : null;
}

export function usageTotals(calls = []) {
  const t = { calls: calls.length, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 };
  for (const c of calls) {
    t.inputTokens += c.input;
    t.outputTokens += c.output;
    t.cacheReadTokens += c.cacheRead;
    t.cacheWriteTokens += c.cacheWrite;
    t.cacheWrite1hTokens += c.cacheWrite1h || 0;
  }
  return t;
}

/**
 * The system prompt and tool definitions are sent with every request, but most
 * transcripts do not record them. When the log has real usage, the first API
 * call's input size minus everything the transcript shows before that call
 * measures that hidden, fixed overhead.
 *
 * When the log does record the tool definitions (newer Claude Code versions),
 * they are itemized first, per MCP server, and only an unexplained remainder
 * is added as a measured block.
 */
function addFixedOverhead(session) {
  const head = [];
  const schemas = session.toolSchemas;
  if (schemas) {
    if (schemas.systemTokens) head.push(fixedEvent('System prompt', schemas.systemTokens));
    const loaded = schemas.tools.filter((t) => !t.deferred);
    const builtin = loaded.filter((t) => !t.server);
    if (builtin.length) head.push(fixedEvent(`Built-in tool schemas (${builtin.length} tools)`, sumTokens(builtin)));
    const byServer = new Map();
    for (const t of loaded.filter((x) => x.server)) {
      const list = byServer.get(t.server) || [];
      list.push(t);
      byServer.set(t.server, list);
    }
    for (const [server, list] of byServer) {
      const ev = fixedEvent(`MCP server: ${server} (${list.length} tools)`, sumTokens(list));
      ev.mcpServer = server;
      head.push(ev);
    }
    session.deferredTools = schemas.tools.length - loaded.length;
  }

  const first = session.calls[0];
  if (first && first.context > 0) {
    const shown = session.events.filter((e) => e.seq < first.seq).reduce((a, e) => a + e.tokens, 0);
    const rest = first.context - shown - sumTokens(head);
    if (rest > Math.max(1000, first.context * 0.1)) {
      const itemized = head.length > 0 || session.events.some((e) => e.category === 'system_mcp');
      const ev = fixedEvent(itemized ? 'Other fixed overhead (measured)' : 'System prompt + tool schemas (measured)', rest);
      ev.measured = true;
      ev.snippet = "Not written to the transcript. Measured: the first API call's input tokens minus the transcript text sent with it.";
      head.push(ev);
    }
  }
  session.events = head.concat(session.events);
}

function fixedEvent(label, tokens) {
  return { seq: -1, turn: 0, category: 'system_mcp', label, tokens, chars: tokens * 4, snippet: '' };
}

function sumTokens(items) {
  return items.reduce((a, t) => a + t.tokens, 0);
}

// ---------------------------------------------------------------------------
// Discovery

export function defaultRoots(home = os.homedir()) {
  return [
    path.join(home, '.claude', 'projects'),
    path.join(home, '.codex', 'sessions'),
    path.join(home, '.codex', 'archived_sessions'),
    path.join(home, '.gemini', 'antigravity-cli', 'brain'),
  ];
}

function walkJsonl(dir, maxDepth, results) {
  if (maxDepth < 0) return results;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'chunks') continue;
      walkJsonl(full, maxDepth - 1, results);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const st = fs.statSync(full);
        if (st.size > 300) results.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
      } catch {
        // unreadable: skip
      }
    }
  }
  return results;
}

/**
 * Lists transcript files under `roots`, newest first, without parsing them.
 * Claude Code subagent transcripts are left out unless asked for. Antigravity
 * writes each conversation twice (transcript.jsonl and the more complete
 * transcript_full.jsonl); only the full copy is kept.
 */
export function findTranscripts({ roots = defaultRoots(), includeSubagents = false } = {}) {
  const found = [];
  for (const root of roots) walkJsonl(root, 5, found);
  const fullDirs = new Set(found.filter((f) => path.basename(f.path) === 'transcript_full.jsonl').map((f) => path.dirname(f.path)));
  return found
    .filter((f) => includeSubagents || !isSubagentPath(f.path))
    .filter((f) => !(path.basename(f.path) === 'transcript.jsonl' && fullDirs.has(path.dirname(f.path))))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Parses the `limit` most recent transcripts on this machine.
 * Files that fail to parse are skipped and reported through `opts.errors`.
 */
export function discoverLocalSessions(limit = 15, opts = {}) {
  const files = opts.files || findTranscripts(opts);
  const sessions = [];
  for (const item of files) {
    if (sessions.length >= limit) break;
    try {
      const parsed = parseTranscriptFile(item.path);
      if (parsed.events.some((e) => e.seq >= 0)) sessions.push(parsed);
    } catch (err) {
      if (opts.errors) opts.errors.push({ path: item.path, message: err.message });
    }
  }
  return sessions;
}
