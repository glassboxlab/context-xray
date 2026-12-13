import { MODEL_PRICING, CACHE_WRITE_MULTIPLIER, resolvePricingKey, costOf } from './pricing.mjs';
import { usageTotals } from './parsers.mjs';

export { MODEL_PRICING, resolvePricingKey } from './pricing.mjs';

export const CATEGORY_META = {
  system_mcp: { label: 'System prompt & tool schemas', color: '#f97316', short: 'MCP/Sys' },
  injected: { label: 'Injected context', color: '#f472b6', short: 'Injected' },
  file_read: { label: 'File reads', color: '#3b82f6', short: 'Files' },
  tool_output: { label: 'Tool / Bash outputs', color: '#ef4444', short: 'Tools' },
  thinking: { label: 'Reasoning / Thinking', color: '#a855f7', short: 'Think' },
  assistant: { label: 'Assistant replies', color: '#10b981', short: 'Assistant' },
  tool_call: { label: 'Tool calls', color: '#06b6d4', short: 'Calls' },
  user: { label: 'User prompts', color: '#eab308', short: 'User' },
};

const OUTPUT_CATEGORIES = new Set(['assistant', 'thinking', 'tool_call']);

// Used for pricing when a transcript does not name its model.
const SOURCE_DEFAULT_MODEL = { codex: 'gpt-5.2-codex', antigravity: 'gemini-3-pro' };
const knownModel = (m) => (m && m !== 'unknown' ? m : null);

// Thresholds for the findings. Each "avoidable" estimate states its assumption in the finding's detail text.
export const THRESHOLDS = {
  repeatedReadMinTokens: 1000, // report a file once its redundant re-reads add up to this much
  largeReadTokens: 12000, //      a single file read this big is flagged
  targetedReadTokens: 3000, //    what a targeted read (~300 lines) of that file would cost instead
  noisyOutputTokens: 8000, //     a single tool output this big is flagged
  trimmedOutputTokens: 1000, //   what the last ~80 lines of that output would cost instead
  fixedOverheadTokens: 15000, //  fixed per-request overhead worth pointing out
  generatedReadMinTokens: 1000,
  maxPerType: 5,
};

const LOCKFILE = /(^|[\\/])(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum|flake\.lock)$/i;
const GENERATED = /(^|[\\/])(dist|build|\.next|\.nuxt|coverage|node_modules|vendor|target|__pycache__)[\\/]|\.min\.(js|css)$|\.(js|css)\.map$/i;

export function isLockfile(p) {
  return LOCKFILE.test(String(p || ''));
}
export function isGenerated(p) {
  return GENERATED.test(String(p || ''));
}

/**
 * Turns a parsed session into a report: where the tokens went, what each
 * item cost over the rest of the session, and findings that say what to
 * change and how much it would save.
 *
 * Two kinds of numbers appear:
 *   measured   from usage records the agent wrote (API calls, peak context, cost)
 *   estimated  from transcript text (~4 chars per token): per-item sizes and savings
 */
export function analyzeSession(session, pricingKey = null) {
  const events = (session.events || []).map((e) => ({ ...e })).sort((a, b) => a.seq - b.seq);
  const compactionSeqs = (session.compactions || []).map((c) => c.seq).sort((a, b) => a - b);
  const measured = (session.calls || []).length > 0;
  const calls = measured ? [...session.calls].sort((a, b) => a.seq - b.seq) : implicitCalls(events, compactionSeqs);
  const callSeqs = calls.map((c) => c.seq);

  const resolvedPricingKey = resolvePricingKey(pricingKey || knownModel(session.model) || SOURCE_DEFAULT_MODEL[session.source]);
  const pricing = MODEL_PRICING[resolvedPricingKey];
  const writePrice = (pricing.inputPer1M * CACHE_WRITE_MULTIPLIER) / 1e6;
  const readPrice = pricing.cacheReadPer1M / 1e6;

  // How many later API calls re-sent each item, until a compaction dropped it.
  // The system prompt and tool schemas are re-sent on every call.
  let ci = 0;
  for (const ev of events) {
    if (ev.seq < 0) {
      ev.carriedCalls = calls.length;
    } else {
      while (ci < compactionSeqs.length && compactionSeqs[ci] <= ev.seq) ci++;
      const nextCompaction = ci < compactionSeqs.length ? compactionSeqs[ci] : Infinity;
      ev.carriedCalls = countBetween(callSeqs, ev.seq, nextCompaction);
    }
    ev.resentTokens = ev.tokens * ev.carriedCalls;
  }

  // Composition
  const byCategory = {};
  for (const key of Object.keys(CATEGORY_META)) byCategory[key] = { tokens: 0, count: 0, pct: 0, resentTokens: 0 };
  let totalTokens = 0;
  for (const ev of events) {
    if (!byCategory[ev.category]) ev.category = 'tool_output';
    const cat = byCategory[ev.category];
    cat.tokens += ev.tokens;
    cat.count += 1;
    cat.resentTokens += ev.resentTokens;
    totalTokens += ev.tokens;
  }
  for (const v of Object.values(byCategory)) v.pct = totalTokens > 0 ? round1((v.tokens / totalTokens) * 100) : 0;

  // Per-turn growth
  const turnMap = new Map();
  const turnEntry = (t) => {
    if (!turnMap.has(t)) turnMap.set(t, { turn: t, addedTokens: 0, categories: {}, peakContext: 0 });
    return turnMap.get(t);
  };
  for (const ev of events) {
    const e = turnEntry(ev.turn ?? 0);
    e.addedTokens += ev.tokens;
    e.categories[ev.category] = (e.categories[ev.category] || 0) + ev.tokens;
  }
  for (const c of calls) {
    const e = turnEntry(c.turn ?? 0);
    e.peakContext = Math.max(e.peakContext, c.context);
  }
  let cumulative = 0;
  const timeline = [...turnMap.values()].sort((a, b) => a.turn - b.turn).map((t) => {
    cumulative += t.addedTokens;
    return { ...t, cumulativeTokens: cumulative };
  });

  const peakContextTokens = calls.reduce((m, c) => Math.max(m, c.context), 0);
  const contextSeries = downsample(calls.map((c, i) => ({ call: i + 1, turn: c.turn, context: c.context })), 400);
  const compactionMarks = (session.compactions || []).map((c) => ({ call: countBetween(callSeqs, -Infinity, c.seq), preTokens: c.preTokens ?? null }));

  // Usage and cost
  let usage;
  if (measured) {
    const u = usageTotals(calls);
    usage = { input: u.inputTokens, cacheWrite: u.cacheWriteTokens, cacheWrite1h: u.cacheWrite1hTokens, cacheRead: u.cacheReadTokens, output: u.outputTokens };
  } else {
    // No usage records: assume the agent caches its prompt, as Claude Code and Codex do.
    // Each item is written to the cache once and read back on every later call.
    const sent = calls.reduce((a, c) => a + c.context, 0);
    const written = Math.min(sent, events.filter((e) => !OUTPUT_CATEGORIES.has(e.category)).reduce((a, e) => a + e.tokens, 0));
    const output = events.filter((e) => OUTPUT_CATEGORIES.has(e.category)).reduce((a, e) => a + e.tokens, 0);
    usage = { input: 0, cacheWrite: written, cacheWrite1h: 0, cacheRead: Math.max(0, sent - written), output };
  }
  let costUsd = 0;
  if (measured && !pricingKey) {
    for (const c of calls) costUsd += costOf(c, knownModel(c.model) ? MODEL_PRICING[resolvePricingKey(c.model)] : pricing);
  } else {
    costUsd = costOf(usage, pricing);
  }

  // Findings
  const ctx = { session, events, calls, compactionSeqs, writePrice, readPrice };
  const diagnostics = [
    ...findUnusedMcp(ctx),
    ...findFixedOverhead(ctx),
    ...findGeneratedReads(ctx),
    ...findRepeatedReads(ctx),
    ...findLargeReads(ctx),
    ...findNoisyOutputs(ctx),
    ...findCompactions(ctx),
  ];
  diagnostics.sort((a, b) => (a.severity === 'info') - (b.severity === 'info') || (b.savingsUsd ?? 0) - (a.savingsUsd ?? 0) || b.wastedTokens - a.wastedTokens);

  const estimatedWasteTokens = Math.min(totalTokens, diagnostics.reduce((a, d) => a + d.wastedTokens, 0));
  const avoidableResentTokens = diagnostics.reduce((a, d) => a + d.resentTokens, 0);
  const wastePct = totalTokens > 0 ? round1((estimatedWasteTokens / totalTokens) * 100) : 0;
  const potentialSavingsUsd = round3(Math.min(costUsd, diagnostics.reduce((a, d) => a + (d.savingsUsd || 0), 0)));
  const healthScore = Math.max(10, Math.min(100, Math.round(100 - wastePct * 1.15)));
  const grade = healthScore >= 85 ? 'A' : healthScore >= 70 ? 'B' : healthScore >= 55 ? 'C' : healthScore >= 40 ? 'D' : 'F';

  const topHogs = [...events]
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 12)
    .map((ev) => ({
      turn: ev.turn,
      category: ev.category,
      label: ev.label,
      tokens: ev.tokens,
      resentTokens: ev.resentTokens,
      carriedCalls: ev.carriedCalls,
      measured: Boolean(ev.measured),
      pct: totalTokens > 0 ? round1((ev.tokens / totalTokens) * 100) : 0,
      snippet: ev.snippet,
    }));

  return {
    id: session.id,
    name: session.name,
    project: session.project || null,
    filePath: session.filePath,
    source: session.source,
    model: session.model,
    modifiedAt: session.modifiedAt,
    isSubagent: Boolean(session.isSubagent),
    isDemo: Boolean(session.isDemo),
    usageSource: measured ? 'measured' : 'estimated',
    pricingKey: resolvedPricingKey,
    totalTokens,
    peakContextTokens,
    contextWindow: session.contextWindow || null,
    apiCalls: calls.length,
    compactions: compactionSeqs.length,
    usage: { calls: calls.length, inputTokens: usage.input, outputTokens: usage.output, cacheReadTokens: usage.cacheRead, cacheWriteTokens: usage.cacheWrite, cacheWrite1hTokens: usage.cacheWrite1h },
    billedInputTokens: usage.input + usage.cacheWrite + usage.cacheRead,
    billedOutputTokens: usage.output,
    estimatedCostUsd: round3(costUsd),
    loggedCostUsd: session.loggedCostUsd ?? null,
    potentialSavingsUsd,
    estimatedWasteTokens,
    avoidableResentTokens,
    wastePct,
    healthScore,
    grade,
    turnCount: Math.max(1, events.filter((e) => e.category === 'user').length),
    byCategory,
    timeline,
    contextSeries,
    compactionMarks,
    diagnostics,
    topHogs,
    parseStats: session.parseStats || null,
    events,
  };
}

// ---------------------------------------------------------------------------
// Findings. Each has { type, severity, title, detail, fix, wastedTokens,
// resentTokens, savingsUsd }: wastedTokens is how much smaller the context
// would have been, resentTokens how many fewer input tokens later calls would
// have sent, and savingsUsd what both are worth at cache-write and cache-read
// prices (null when the finding has no savings estimate).

function finding(ctx, f) {
  const wasted = Math.max(0, Math.round(f.wastedTokens || 0));
  const resent = Math.max(0, Math.round(f.resentTokens || 0));
  return {
    ...f,
    wastedTokens: wasted,
    resentTokens: resent,
    savingsUsd: f.savingsUsd === null ? null : round3(wasted * ctx.writePrice + resent * ctx.readPrice),
  };
}

function findUnusedMcp(ctx) {
  const { events, session } = ctx;
  const used = new Set(events.filter((e) => e.category !== 'system_mcp' && e.mcpServer).map((e) => e.mcpServer));
  const out = [];
  for (const ev of events) {
    if (ev.category !== 'system_mcp' || !ev.mcpServer || used.has(ev.mcpServer)) continue;
    out.push(finding(ctx, {
      severity: ev.tokens >= 10000 ? 'high' : 'medium',
      type: 'mcp_bloat',
      title: `MCP server "${ev.mcpServer}" was loaded but never called`,
      detail: `Its tool definitions take ~${fmt(ev.tokens)} tokens and were sent with all ${fmt(ev.carriedCalls)} API calls of this session.`,
      fix: mcpFix(session.source, ev.mcpServer),
      wastedTokens: ev.tokens,
      resentTokens: ev.tokens * Math.max(0, ev.carriedCalls - 1),
    }));
  }
  return out.sort((a, b) => b.wastedTokens - a.wastedTokens).slice(0, 8);
}

function mcpFix(source, server) {
  if (source === 'claude-code') return `Turn it off where you don't need it (\`claude mcp remove ${server}\`), or add it only to the projects that use it (\`claude mcp add --scope project\`). \`/context\` in Claude Code shows what each server costs.`;
  if (source === 'codex') return `Remove the \`[mcp_servers.${server}]\` entry from ~/.codex/config.toml, or keep it only in the profiles that use it.`;
  return `Disable the "${server}" MCP server for this workspace.`;
}

function findFixedOverhead(ctx) {
  const { events, calls, session } = ctx;
  const fixed = events.filter((e) => e.seq < 0 && e.category === 'system_mcp');
  const total = fixed.reduce((a, e) => a + e.tokens, 0);
  // Only when the overhead is not already itemized per MCP server.
  if (total < THRESHOLDS.fixedOverheadTokens || fixed.some((e) => e.mcpServer) || !calls.length) return [];
  const measured = fixed.some((e) => e.measured);
  const fix = session.source === 'claude-code'
    ? 'Run `/context` in Claude Code to see the breakdown (system prompt, tools, MCP servers, CLAUDE.md). Remove MCP servers you rarely use (`claude mcp remove <name>`) and keep CLAUDE.md short.'
    : session.source === 'codex'
      ? 'Check which MCP servers ~/.codex/config.toml loads and how long your AGENTS.md files are.'
      : 'Check which MCP servers and instruction files the agent loads.';
  return [finding(ctx, {
    severity: 'info',
    type: 'fixed_overhead',
    title: `Every request starts with ~${fmt(total)} tokens of system prompt and tool schemas`,
    detail: `${measured ? 'Measured from the first API call. ' : ''}Re-sent with each of the ${fmt(calls.length)} API calls (${fmt(total * calls.length)} input tokens, mostly cache reads). How much of it you can cut depends on your setup.`,
    fix,
    wastedTokens: 0,
    resentTokens: 0,
    savingsUsd: null,
  })];
}

function findGeneratedReads(ctx) {
  const byFile = new Map();
  for (const ev of ctx.events) {
    if (ev.category !== 'file_read' || !ev.fileRef) continue;
    const lock = isLockfile(ev.fileRef);
    if (!lock && !isGenerated(ev.fileRef)) continue;
    const e = byFile.get(ev.fileRef) || { lock, tokens: 0, resent: 0, reads: 0 };
    e.tokens += ev.tokens;
    e.resent += ev.resentTokens;
    e.reads++;
    byFile.set(ev.fileRef, e);
  }
  const out = [];
  for (const [file, e] of byFile) {
    if (e.tokens < THRESHOLDS.generatedReadMinTokens) continue;
    out.push(finding(ctx, {
      severity: e.tokens >= 5000 ? 'high' : 'medium',
      type: e.lock ? 'lockfile_read' : 'generated_read',
      title: `${e.lock ? 'Lockfile' : 'Generated file'} read into context: ${file}${e.reads > 1 ? ` (${e.reads}x)` : ''}`,
      detail: `~${fmt(e.tokens)} tokens of machine-written content the agent rarely needs in full.`,
      fix: denyFix(ctx.session.source, file),
      wastedTokens: e.tokens,
      resentTokens: e.resent,
      fileRef: file,
    }));
  }
  return out.sort((a, b) => b.wastedTokens - a.wastedTokens).slice(0, THRESHOLDS.maxPerType);
}

function denyFix(source, file) {
  const base = String(file).split(/[\\/]/).pop();
  if (source === 'claude-code') return `Block it in .claude/settings.json: "permissions": { "deny": ["Read(**/${base})"] }. \`npx @glassboxlab/context-xray --fix-ignore\` adds rules for common lockfiles and build output.`;
  if (source === 'codex') return `Tell the agent in AGENTS.md not to open ${base}; to check one dependency, grep for it instead.`;
  return `Add ${base} to your agent's ignore rules (for example .cursorignore, or permissions.deny in .claude/settings.json).`;
}

function findRepeatedReads(ctx) {
  const { events, compactionSeqs } = ctx;
  const lastRead = new Map(); // readKey -> seq of the previous read
  const lastWrite = new Map(); // fileRef -> seq of the last write
  const byFile = new Map();
  for (const ev of events) {
    if (ev.writesFile) lastWrite.set(ev.writesFile, ev.seq);
    if (ev.category !== 'file_read' || !ev.fileRef || isLockfile(ev.fileRef)) continue;
    const key = ev.readKey || ev.fileRef;
    const prev = lastRead.get(key);
    lastRead.set(key, ev.seq);
    const e = byFile.get(ev.fileRef) || { reads: 0, redundant: 0, tokens: 0, resent: 0 };
    e.reads++;
    byFile.set(ev.fileRef, e);
    if (prev === undefined) continue;
    const changed = (lastWrite.get(ev.fileRef) ?? -Infinity) > prev;
    const compacted = compactionSeqs.some((s) => s > prev && s < ev.seq);
    if (changed || compacted) continue;
    e.redundant++;
    e.tokens += ev.tokens;
    e.resent += ev.resentTokens;
  }
  const out = [];
  for (const [file, e] of byFile) {
    if (!e.redundant || e.tokens < THRESHOLDS.repeatedReadMinTokens) continue;
    out.push(finding(ctx, {
      severity: e.tokens >= 10000 ? 'high' : 'medium',
      type: 'repeated_read',
      title: `${file} re-read ${e.redundant === 1 ? "once" : `${e.redundant} times`} without changes in between`,
      detail: `Read ${e.reads} times; ${e.redundant} of those reads returned content that was already in context (~${fmt(e.tokens)} tokens).`,
      fix: 'The earlier read was still in context. Point the agent at it, or read only the lines needed (offset/limit) instead of the whole file again.',
      wastedTokens: e.tokens,
      resentTokens: e.resent,
      fileRef: file,
    }));
  }
  return out.sort((a, b) => b.wastedTokens - a.wastedTokens).slice(0, THRESHOLDS.maxPerType);
}

function findLargeReads(ctx) {
  const seen = new Set();
  const out = [];
  for (const ev of ctx.events) {
    if (ev.category !== 'file_read' || !ev.fileRef) continue;
    const key = ev.readKey || ev.fileRef;
    if (seen.has(key)) continue; // re-reads are covered by repeated_read
    seen.add(key);
    if (ev.tokens < THRESHOLDS.largeReadTokens || isLockfile(ev.fileRef) || isGenerated(ev.fileRef)) continue;
    const keep = THRESHOLDS.targetedReadTokens;
    out.push(finding(ctx, {
      severity: 'medium',
      type: 'large_read',
      title: `Large file read: ${ev.fileRef} (~${fmt(ev.tokens)} tokens)`,
      detail: `Turn ${ev.turn}. The estimate assumes a targeted read of ~300 lines (~${fmt(keep)} tokens) would have been enough.`,
      fix: 'Search first (grep for the symbol) and read only that range with offset/limit; for data files, read the head.',
      wastedTokens: ev.tokens - keep,
      resentTokens: (ev.tokens - keep) * ev.carriedCalls,
      fileRef: ev.fileRef,
    }));
  }
  return out.sort((a, b) => b.wastedTokens - a.wastedTokens).slice(0, THRESHOLDS.maxPerType);
}

function findNoisyOutputs(ctx) {
  const keep = THRESHOLDS.trimmedOutputTokens;
  const items = ctx.events
    .filter((e) => e.category === 'tool_output' && e.tokens >= THRESHOLDS.noisyOutputTokens)
    .map((ev) => finding(ctx, {
      severity: ev.tokens >= 20000 ? 'high' : 'medium',
      type: 'noisy_output',
      title: `Large tool output on turn ${ev.turn}: ${ev.label}`,
      detail: `~${fmt(ev.tokens)} tokens, carried through ${fmt(ev.carriedCalls)} more API calls. The estimate assumes the last ~80 lines (~${fmt(keep)} tokens) would have been enough.`,
      fix: ev.mcpServer
        ? 'Ask this MCP tool for less (filters, page size, fields), or let a subagent call it and report back a summary.'
        : 'Trim output before it reaches the agent: `| tail -n 80`, quiet or summary reporters (`-q`, `--silent`, `--reporter=dot`), or write to a file and grep it.',
      wastedTokens: ev.tokens - keep,
      resentTokens: (ev.tokens - keep) * ev.carriedCalls,
    }));
  items.sort((a, b) => b.savingsUsd - a.savingsUsd || b.wastedTokens - a.wastedTokens);
  const shown = items.slice(0, THRESHOLDS.maxPerType);
  const rest = items.slice(THRESHOLDS.maxPerType);
  if (rest.length) {
    shown.push(finding(ctx, {
      severity: 'medium',
      type: 'noisy_output',
      title: `${rest.length} more large tool outputs (over ${fmt(THRESHOLDS.noisyOutputTokens)} tokens each)`,
      detail: `Together ~${fmt(rest.reduce((a, d) => a + d.wastedTokens + keep, 0))} tokens.`,
      fix: shown[0].fix,
      wastedTokens: rest.reduce((a, d) => a + d.wastedTokens, 0),
      resentTokens: rest.reduce((a, d) => a + d.resentTokens, 0),
    }));
  }
  return shown;
}

function findCompactions(ctx) {
  const list = ctx.session.compactions || [];
  if (!list.length) return [];
  const pre = list.map((c) => c.preTokens).filter(Boolean);
  return [finding(ctx, {
    severity: 'info',
    type: 'compaction',
    title: `Context filled up and was compacted ${list.length}x`,
    detail: `${pre.length ? `Context before compaction: ${pre.map(fmt).join(', ')} tokens. ` : ''}After each compaction the agent works from a summary instead of the full history.`,
    fix: 'Keep one task per session (`/clear` between tasks in Claude Code), and fix the findings above so the window fills more slowly.',
    wastedTokens: 0,
    resentTokens: 0,
    savingsUsd: null,
  })];
}

// ---------------------------------------------------------------------------
// Helpers

/**
 * Without usage records, assume one API call before each run of model output
 * (reply, thinking, tool call); its input is everything in context so far.
 */
function implicitCalls(events, compactionSeqs) {
  const fixed = events.filter((e) => e.seq < 0).reduce((a, e) => a + e.tokens, 0);
  const calls = [];
  let context = 0;
  let prevOutput = false;
  let ci = 0;
  for (const ev of events) {
    while (ci < compactionSeqs.length && compactionSeqs[ci] < ev.seq) {
      context = fixed;
      ci++;
    }
    const isOut = OUTPUT_CATEGORIES.has(ev.category);
    if (isOut && !prevOutput) calls.push({ seq: ev.seq - 0.5, turn: ev.turn, context, input: context, cacheRead: 0, cacheWrite: 0, output: 0, model: null });
    prevOutput = isOut;
    context += ev.tokens;
  }
  return calls;
}

/** Number of values v in the sorted array with lo < v < hi. */
function countBetween(sorted, lo, hi) {
  return Math.max(0, bound(sorted, hi, false) - bound(sorted, lo, true));
}

/** First index whose value is >= x (or > x when `after`). */
function bound(a, x, after) {
  let l = 0;
  let h = a.length;
  while (l < h) {
    const m = (l + h) >> 1;
    if (a[m] < x || (after && a[m] === x)) l = m + 1;
    else h = m;
  }
  return l;
}

function downsample(points, max) {
  if (points.length <= max) return points;
  const size = Math.ceil(points.length / max);
  const out = [];
  for (let i = 0; i < points.length; i += size) {
    const bucket = points.slice(i, i + size);
    out.push(bucket.reduce((m, p) => (p.context > m.context ? p : m), bucket[0]));
  }
  return out;
}

const round1 = (n) => +n.toFixed(1);
const round3 = (n) => +n.toFixed(3);
const fmt = (n) => Math.round(n).toLocaleString('en-US');
