import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoSessions, parseTranscriptFile } from '../src/parsers.mjs';
import { analyzeSession, isLockfile, isGenerated } from '../src/analyzer.mjs';
import { resolvePricingKey, MODEL_PRICING, costOf } from '../src/pricing.mjs';
import { tmpDir, claudeSession, codexSession, CLAUDE_USAGE } from './fixtures.mjs';

// Minimal hand-built session: events in order, no usage records.
function session(events, extra = {}) {
  return { id: 't', name: 't', source: 'claude-code', model: 'claude-sonnet-4-6', events: events.map((e, i) => ({ seq: i, turn: 1, chars: 0, snippet: '', ...e })), calls: [], compactions: [], ...extra };
}
const read = (file, tokens) => ({ category: 'file_read', label: `Read ${file}`, fileRef: file, readKey: file, tokens });
const reply = { category: 'assistant', label: 'reply', tokens: 10 };

test('demo session: finds MCP bloat, lockfile read, repeated reads and noisy output', () => {
  const [claudeDemo] = buildDemoSessions();
  const report = analyzeSession(claudeDemo);
  assert.ok(report.totalTokens > 100000);
  assert.ok(report.wastePct > 30, `Expected waste > 30%, got ${report.wastePct}%`);
  for (const type of ['mcp_bloat', 'lockfile_read', 'repeated_read', 'noisy_output']) {
    assert.ok(report.diagnostics.some((d) => d.type === type), `missing ${type}`);
  }
  assert.equal(report.usageSource, 'estimated');
  assert.ok(report.timeline.length >= 3);
  assert.ok(report.estimatedCostUsd > 0);
  assert.ok(report.potentialSavingsUsd > 0 && report.potentialSavingsUsd <= report.estimatedCostUsd);
});

test('demo session: a used MCP server is not flagged, unused ones are', () => {
  const report = analyzeSession(buildDemoSessions()[0]);
  const flagged = report.diagnostics.filter((d) => d.type === 'mcp_bloat').map((d) => d.title);
  assert.ok(flagged.some((t) => t.includes('"playwright"')));
  assert.ok(flagged.some((t) => t.includes('"postgres"')));
  assert.ok(!flagged.some((t) => t.includes('"github"')), 'github was called in turn 3');
});

test('a re-read after the file was edited is not waste; a re-read without changes is', () => {
  const edit = { category: 'tool_call', label: 'Edit', writesFile: 'a.js', fileRef: 'a.js', tokens: 20 };
  const changed = analyzeSession(session([read('a.js', 3000), reply, edit, reply, read('a.js', 3000), reply]));
  assert.ok(!changed.diagnostics.some((d) => d.type === 'repeated_read'));
  const unchanged = analyzeSession(session([read('a.js', 3000), reply, read('a.js', 3000), reply]));
  const d = unchanged.diagnostics.find((x) => x.type === 'repeated_read');
  assert.equal(d.wastedTokens, 3000);
});

test('reading different line ranges of one file is not a repeated read', () => {
  const r1 = { ...read('big.py', 3000), readKey: 'big.py#1:200' };
  const r2 = { ...read('big.py', 3000), readKey: 'big.py#200:400' };
  const report = analyzeSession(session([r1, reply, r2, reply]));
  assert.ok(!report.diagnostics.some((d) => d.type === 'repeated_read'));
});

test('a compaction stops an item from being carried into later calls', () => {
  const s = session([read('a.js', 1000), reply, reply, { category: 'user', label: 'p', tokens: 5 }, reply]);
  const base = analyzeSession(s);
  const withCompaction = analyzeSession({ ...s, compactions: [{ seq: 2.5 }] });
  const carried = (r) => r.events.find((e) => e.category === 'file_read').carriedCalls;
  assert.equal(carried(base), 2);
  assert.equal(carried(withCompaction), 1);
  assert.equal(withCompaction.compactions, 1);
  assert.ok(withCompaction.diagnostics.some((d) => d.type === 'compaction'));
});

test('large outputs: savings assume the output trimmed to ~1k tokens, extras are grouped', () => {
  const outs = [];
  for (let i = 0; i < 7; i++) outs.push({ category: 'tool_output', label: `Bash output: step ${i}`, tokens: 9000 + i }, reply);
  const report = analyzeSession(session(outs));
  const noisy = report.diagnostics.filter((d) => d.type === 'noisy_output');
  assert.equal(noisy.length, 6, '5 listed + 1 summary');
  assert.ok(noisy.some((d) => /2 more large tool outputs/.test(d.title)));
  const single = noisy.filter((d) => !/more large/.test(d.title));
  for (const d of single) {
    const step = Number(d.title.match(/step (\d)/)[1]);
    assert.equal(d.wastedTokens, 9000 + step - 1000);
  }
  assert.match(single[0].title, /step 0/, 'ranked by savings: the earliest output was carried longest');
});

test('lockfiles and build output are recognized', () => {
  assert.ok(isLockfile('frontend/package-lock.json'));
  assert.ok(isLockfile('Cargo.lock'));
  assert.ok(!isLockfile('src/lock.ts'));
  assert.ok(isGenerated('dist/app.js'));
  assert.ok(isGenerated('public/vendor.min.js'));
  assert.ok(!isGenerated('src/build.ts'));
});

test('measured usage: cost is computed per call from the logged token counts', () => {
  const report = analyzeSession(parseTranscriptFile(claudeSession(tmpDir())));
  assert.equal(report.usageSource, 'measured');
  assert.equal(report.apiCalls, CLAUDE_USAGE.length);
  const p = MODEL_PRICING['claude-sonnet-4-6'];
  const expected = CLAUDE_USAGE.reduce((a, u) => a + costOf({ input: u.input, cacheWrite: u.write, cacheWrite1h: u.write1h, cacheRead: u.read, output: u.output }, p), 0);
  assert.equal(report.estimatedCostUsd, +expected.toFixed(3));
  assert.equal(report.peakContextTokens, Math.max(...CLAUDE_USAGE.map((u) => u.input + u.write + u.read)));
  assert.equal(report.contextSeries.length, CLAUDE_USAGE.length);
  assert.equal(report.compactionMarks[0].call, 6, 'compaction happened after the 6th call');
});

test('measured usage: findings on the Claude fixture', () => {
  const report = analyzeSession(parseTranscriptFile(claudeSession(tmpDir())));
  const types = report.diagnostics.map((d) => d.type);
  assert.ok(types.includes('mcp_bloat') && types.includes('lockfile_read') && types.includes('noisy_output'));
  const repeated = report.diagnostics.find((d) => d.type === 'repeated_read');
  assert.match(repeated.title, /re-read once/, 'the read after the Edit is not counted');
  for (const d of report.diagnostics) {
    assert.ok(d.fix && d.title && d.detail, `${d.type} has text`);
    assert.ok(d.savingsUsd === null || d.savingsUsd >= 0);
  }
});

test('a pricing override reprices measured usage at one rate', () => {
  const s = parseTranscriptFile(codexSession(tmpDir()));
  const asLogged = analyzeSession(s);
  const asOpus = analyzeSession(s, 'claude-opus-4-1');
  assert.equal(asLogged.pricingKey, 'gpt-5.2-codex');
  assert.equal(asOpus.pricingKey, 'claude-opus-4-1');
  assert.ok(asOpus.estimatedCostUsd > asLogged.estimatedCostUsd);
});

test('model ids resolve to the right pricing row', () => {
  const cases = {
    'claude-opus-5-6': 'claude-opus-5-6',
    'claude-opus-5-6[1m]': 'claude-opus-5-6',
    'claude-opus-5-5': 'claude-opus-5-5',
    'claude-opus-5-5[1m]': 'claude-opus-5-5',
    'claude-opus-4-6': 'claude-opus-4-6',
    'claude-opus-4-7': 'claude-opus-4-6',
    'claude-opus-4-1-20250805': 'claude-opus-4-1',
    'claude-sonnet-5-6': 'claude-sonnet-5-6',
    'anthropic/claude-sonnet-5.6': 'claude-sonnet-5-6',
    'claude-sonnet-5-5': 'claude-sonnet-5-5',
    'claude-sonnet-5[1m]': 'claude-sonnet-5',
    'claude-sonnet-4-5-20250929': 'claude-sonnet-4-6',
    'claude-haiku-4-5': 'claude-haiku-4-5',
    'claude-fable-5-2': 'claude-fable-5-2',
    'us.anthropic.claude-sonnet-4-6': 'claude-sonnet-4-6',
    'gpt-5.2-codex': 'gpt-5.2-codex',
    'gemini-3-pro-preview': 'gemini-3-pro',
    unknown: 'claude-sonnet-4-6',
  };
  for (const [model, key] of Object.entries(cases)) assert.equal(resolvePricingKey(model), key, model);
});

test('cache write pricing: 1.25x for 5-minute writes, 2x for 1-hour writes', () => {
  const p = { inputPer1M: 4, outputPer1M: 20, cacheReadPer1M: 0.2 };
  assert.equal(costOf({ cacheWrite: 1e6 }, p), 5);
  assert.equal(costOf({ cacheWrite: 1e6, cacheWrite1h: 1e6 }, p), 8);
  assert.equal(costOf({ cacheRead: 1e6, output: 1e6 }, p), 20.2);
});

test('an empty session produces a valid report', () => {
  const report = analyzeSession(session([]));
  assert.equal(report.totalTokens, 0);
  assert.equal(report.wastePct, 0);
  assert.equal(report.grade, 'A');
  assert.deepEqual(report.diagnostics, []);
});
