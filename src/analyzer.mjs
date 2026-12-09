export const MODEL_PRICING = {
  'claude-sonnet-4-6': { label: 'Claude Sonnet 4.6', inputPer1M: 3.0, outputPer1M: 15.0 },
  'claude-opus-4-6': { label: 'Claude Opus 4.6', inputPer1M: 15.0, outputPer1M: 75.0 },
  'gpt-5.2-codex': { label: 'GPT-5.2 / Codex', inputPer1M: 2.5, outputPer1M: 10.0 },
  'gemini-3-pro': { label: 'Gemini 3 Pro', inputPer1M: 1.25, outputPer1M: 5.0 },
  'deepseek-v4': { label: 'DeepSeek V4', inputPer1M: 0.27, outputPer1M: 1.1 },
};

export const CATEGORY_META = {
  system_mcp: { label: 'System & MCP Schemas', color: '#f97316', short: 'MCP/Sys' },
  file_read: { label: 'File Reads', color: '#3b82f6', short: 'Files' },
  tool_output: { label: 'Tool / Bash Outputs', color: '#ef4444', short: 'Tools' },
  thinking: { label: 'Reasoning / Thinking', color: '#a855f7', short: 'Think' },
  assistant: { label: 'Assistant Replies', color: '#10b981', short: 'Assistant' },
  tool_call: { label: 'Tool Calls', color: '#06b6d4', short: 'Calls' },
  user: { label: 'User Prompts', color: '#eab308', short: 'User' },
};

export function analyzeSession(session, pricingKey = null) {
  const events = session.events || [];
  const byCategory = {};
  for (const key of Object.keys(CATEGORY_META)) {
    byCategory[key] = { tokens: 0, count: 0, pct: 0 };
  }

  let totalTokens = 0;
  let outputTokens = 0;
  const fileReads = new Map();
  const oversizedTools = [];
  let mcpSchemaTokens = 0;

  // Turn-by-turn cumulative tracking
  const turnMap = new Map();

  for (const ev of events) {
    const cat = CATEGORY_META[ev.category] ? ev.category : 'tool_output';
    const tok = Math.max(0, ev.tokens || 0);
    byCategory[cat].tokens += tok;
    byCategory[cat].count += 1;
    totalTokens += tok;

    if (cat === 'assistant' || cat === 'thinking' || cat === 'tool_call') {
      outputTokens += tok;
    }
    if (cat === 'system_mcp') {
      mcpSchemaTokens += tok;
    }
    if (cat === 'file_read' && ev.fileRef) {
      const entry = fileReads.get(ev.fileRef) || { count: 0, tokens: 0, label: ev.label };
      entry.count += 1;
      entry.tokens += tok;
      fileReads.set(ev.fileRef, entry);
    }
    if ((cat === 'tool_output' || cat === 'file_read') && tok >= 8000) {
      oversizedTools.push({
        label: ev.label,
        tokens: tok,
        turn: ev.turn,
        category: cat,
        fileRef: ev.fileRef || null,
      });
    }

    const t = ev.turn ?? 0;
    const tEntry = turnMap.get(t) || { turn: t, addedTokens: 0, categories: {} };
    tEntry.addedTokens += tok;
    tEntry.categories[cat] = (tEntry.categories[cat] || 0) + tok;
    turnMap.set(t, tEntry);
  }

  for (const key of Object.keys(byCategory)) {
    byCategory[key].pct = totalTokens > 0 ? +(byCategory[key].tokens / totalTokens * 100).toFixed(1) : 0;
  }

  // Build cumulative turn series
  const turnsSorted = Array.from(turnMap.values()).sort((a, b) => a.turn - b.turn);
  let cumulative = 0;
  const timeline = turnsSorted.map((t) => {
    cumulative += t.addedTokens;
    return { ...t, cumulativeTokens: cumulative };
  });

  // Detect actionable bloat warnings
  const diagnostics = [];
  let estimatedWasteTokens = 0;

  // 1. Repeated file reads
  for (const [fileRef, info] of fileReads.entries()) {
    if (info.count >= 2 && info.tokens >= 2000) {
      const wasted = Math.round(info.tokens * ((info.count - 1) / info.count));
      estimatedWasteTokens += wasted;
      diagnostics.push({
        severity: wasted > 10000 ? 'high' : 'medium',
        type: 'repeated_read',
        title: `Repeatedly read ${fileRef} (${info.count}x)`,
        wastedTokens: wasted,
        fix: `Read only targeted line ranges or pin a compact summary instead of re-reading the full file ${info.count} times.`,
      });
    }
  }

  // 2. MCP / System schema bloat
  const mcpPct = totalTokens > 0 ? (mcpSchemaTokens / totalTokens) * 100 : 0;
  if (mcpSchemaTokens >= 12000 || mcpPct >= 25) {
    const wasted = Math.round(mcpSchemaTokens * 0.65);
    estimatedWasteTokens += wasted;
    diagnostics.push({
      severity: mcpPct >= 30 ? 'high' : 'medium',
      type: 'mcp_bloat',
      title: `Heavy System / MCP Schema Overhead (${mcpPct.toFixed(1)}% of context)`,
      wastedTokens: wasted,
      fix: `Disable unused MCP servers for this workspace or use lazy tool loading. Every turn re-sends these schemas.`,
    });
  }

  // 3. Oversized tool / file dumps
  for (const item of oversizedTools) {
    if (/package-lock\.json|yarn\.lock|pnpm-lock\.yaml/i.test(item.fileRef || item.label)) {
      estimatedWasteTokens += item.tokens;
      diagnostics.push({
        severity: 'high',
        type: 'lockfile_read',
        title: `Lockfile dumped into context (${item.label})`,
        wastedTokens: item.tokens,
        fix: `Add lockfiles to .claudeignore / .cursorignore so agents never read them into context.`,
      });
    } else if (item.category === 'tool_output' && item.tokens >= 10000) {
      const wasted = Math.round(item.tokens * 0.75);
      estimatedWasteTokens += wasted;
      diagnostics.push({
        severity: 'medium',
        type: 'noisy_output',
        title: `Noisy command output on Turn #${item.turn}: ${item.label}`,
        wastedTokens: wasted,
        fix: `Pipe verbose test/build logs through \`| tail -n 80\` or a compact reporter to cut noise by ~75%.`,
      });
    }
  }

  diagnostics.sort((a, b) => b.wastedTokens - a.wastedTokens);

  // Deduplicate waste cap
  estimatedWasteTokens = Math.min(estimatedWasteTokens, Math.round(totalTokens * 0.85));
  const wastePct = totalTokens > 0 ? +(estimatedWasteTokens / totalTokens * 100).toFixed(1) : 0;
  const healthScore = Math.max(10, Math.min(100, Math.round(100 - wastePct * 1.15)));
  const grade =
    healthScore >= 85 ? 'A' : healthScore >= 70 ? 'B' : healthScore >= 55 ? 'C' : healthScore >= 40 ? 'D' : 'F';

  // Cost estimation (uses cumulative turn input tokens to reflect real multi-turn context billing)
  const resolvedPricingKey = resolvePricingKey(pricingKey || session.model);
  const pricing = MODEL_PRICING[resolvedPricingKey] || MODEL_PRICING['claude-sonnet-4-6'];
  const billedInputTokens =
    session.reportedUsage?.inputTokens > 0
      ? session.reportedUsage.inputTokens
      : timeline.reduce((acc, t) => acc + t.cumulativeTokens, 0);
  const billedOutputTokens =
    session.reportedUsage?.outputTokens > 0 ? session.reportedUsage.outputTokens : outputTokens;

  const estimatedCostUsd = +(
    (billedInputTokens / 1_000_000) * pricing.inputPer1M +
    (billedOutputTokens / 1_000_000) * pricing.outputPer1M
  ).toFixed(3);

  const potentialSavingsUsd = +(estimatedCostUsd * (wastePct / 100)).toFixed(3);

  // Top token hogs
  const topHogs = [...events]
    .sort((a, b) => (b.tokens || 0) - (a.tokens || 0))
    .slice(0, 12)
    .map((ev) => ({
      turn: ev.turn,
      category: ev.category,
      label: ev.label,
      tokens: ev.tokens,
      pct: totalTokens > 0 ? +((ev.tokens / totalTokens) * 100).toFixed(1) : 0,
      snippet: ev.snippet,
    }));

  return {
    id: session.id,
    name: session.name,
    filePath: session.filePath,
    source: session.source,
    model: session.model,
    modifiedAt: session.modifiedAt,
    pricingKey: resolvedPricingKey,
    totalTokens,
    billedInputTokens,
    billedOutputTokens,
    estimatedCostUsd,
    potentialSavingsUsd,
    estimatedWasteTokens,
    wastePct,
    healthScore,
    grade,
    turnCount: Math.max(1, timeline.length - (timeline[0]?.turn === 0 ? 1 : 0)),
    byCategory,
    timeline,
    diagnostics,
    topHogs,
    events,
  };
}

function resolvePricingKey(modelStr) {
  const m = String(modelStr || '').toLowerCase();
  if (m.includes('opus')) return 'claude-opus-4-6';
  if (m.includes('sonnet') || m.includes('claude')) return 'claude-sonnet-4-6';
  if (m.includes('gpt') || m.includes('codex') || m.includes('o3')) return 'gpt-5.2-codex';
  if (m.includes('gemini')) return 'gemini-3-pro';
  if (m.includes('deepseek')) return 'deepseek-v4';
  return 'claude-sonnet-4-6';
}
