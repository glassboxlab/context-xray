import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemoSessions, estimateTokens } from '../src/parsers.mjs';
import { analyzeSession } from '../src/analyzer.mjs';

test('estimateTokens handles English and CJK text', () => {
  assert.ok(estimateTokens('hello world') >= 2);
  assert.ok(estimateTokens('这是一个测试上下文火焰图工具') >= 6);
  assert.equal(estimateTokens(''), 0);
});

test('analyzeSession detects MCP bloat, lockfile reads, and repeated reads in demo session', () => {
  const [claudeDemo] = buildDemoSessions();
  const report = analyzeSession(claudeDemo);

  assert.ok(report.totalTokens > 100000);
  assert.ok(report.wastePct > 30, `Expected waste > 30%, got ${report.wastePct}%`);
  assert.ok(report.diagnostics.some((d) => d.type === 'mcp_bloat'));
  assert.ok(report.diagnostics.some((d) => d.type === 'lockfile_read'));
  assert.ok(report.diagnostics.some((d) => d.type === 'repeated_read'));
  assert.ok(report.timeline.length >= 3);
  assert.ok(report.estimatedCostUsd > 0);
});
