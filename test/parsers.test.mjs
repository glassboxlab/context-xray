import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseTranscriptFile, findTranscripts, discoverLocalSessions } from '../src/parsers.mjs';
import { readJsonl } from '../src/jsonl.mjs';
import { shellReadTarget, promptTitle } from '../src/session.mjs';
import { estimateTokens, IMAGE_TOKENS } from '../src/tokens.mjs';
import { tmpDir, claudeSession, codexSession, antigravitySession, genericSession, CLAUDE_USAGE } from './fixtures.mjs';

test('estimateTokens handles English, CJK and empty input', () => {
  assert.equal(estimateTokens('a'.repeat(400)), 100);
  assert.ok(estimateTokens('这是一个测试上下文火焰图工具') >= 8);
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens(null), 0);
});

test('readJsonl skips blank, malformed and truncated lines, handles CRLF and BOM', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'x.jsonl');
  fs.writeFileSync(file, '﻿{"a":1}\r\n\r\nnot json\n[1,2]\n{"b":2}\n{"c":');
  const seen = [];
  const stats = readJsonl(file, (r) => seen.push(r));
  assert.deepEqual(seen, [{ a: 1 }, { b: 2 }]);
  assert.equal(stats.records, 2);
  assert.equal(stats.malformed, 3);
});

test('readJsonl keeps multi-byte characters intact across its 4 MB read chunks', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'big.jsonl');
  const big = '中'.repeat(1_500_000); // 4.5 MB of 3-byte characters: crosses a chunk boundary mid-character
  fs.writeFileSync(file, JSON.stringify({ t: big }) + '\n' + JSON.stringify({ t: 'end' }) + '\n');
  const seen = [];
  readJsonl(file, (r) => seen.push(r.t));
  assert.equal(seen.length, 2);
  assert.equal(seen[0], big);
  assert.equal(seen[1], 'end');
});

test('Claude Code: one API call per message id, real usage, compaction, title and project', () => {
  const s = parseTranscriptFile(claudeSession(tmpDir()));
  assert.equal(s.source, 'claude-code');
  assert.equal(s.name, 'Fix flaky login test');
  assert.equal(s.project, 'webapp');
  assert.equal(s.model, 'claude-sonnet-4-6');
  assert.equal(s.calls.length, CLAUDE_USAGE.length, 'records that repeat a message id are one call');
  assert.equal(s.calls[0].context, 5 + 20000);
  assert.equal(s.calls[1].cacheWrite1h, 1000);
  assert.equal(s.compactions.length, 1);
  assert.equal(s.compactions[0].preTokens, 36800);
  assert.equal(s.parseStats.malformed, 1, 'the cut-off last line is skipped, not fatal');
  assert.equal(s.loggedCostUsd, 0.75, 'cost tallies of separate runs add up');
});

test('Claude Code: tool results are linked to their tool calls by id', () => {
  const s = parseTranscriptFile(claudeSession(tmpDir()));
  const reads = s.events.filter((e) => e.category === 'file_read');
  assert.deepEqual(reads.map((e) => e.fileRef), ['src/app.js', 'src/app.js', 'package-lock.json', 'src/app.js']);
  const bash = s.events.find((e) => e.category === 'tool_output' && e.toolName === 'Bash');
  assert.ok(bash.tokens >= 11000);
  assert.ok(s.events.some((e) => e.writesFile === 'src/app.js'), 'Edit is recorded as a write');
  assert.ok(s.events.some((e) => e.category === 'tool_call' && e.mcpServer === 'github'));
});

test('Claude Code: images count as image tokens, not base64 text; sidechains and unknown records are ignored', () => {
  const s = parseTranscriptFile(claudeSession(tmpDir()));
  const prompt2 = s.events.find((e) => e.label === 'User prompt #2');
  assert.ok(prompt2.tokens >= IMAGE_TOKENS && prompt2.tokens < IMAGE_TOKENS + 50, `got ${prompt2.tokens}`);
  assert.ok(!s.events.some((e) => e.tokens >= 9000 && e.category === 'user'), 'sidechain prompt is not counted');
  assert.equal(s.events.filter((e) => e.category === 'user').length, 2);
  assert.ok(s.events.some((e) => e.category === 'injected' && e.label === 'Compaction summary'));
  assert.ok(s.events.some((e) => e.category === 'injected' && /system-reminder/.test(e.label)), 'meta messages are injected context, not prompts');
});

test('Claude Code: tool schemas are itemized per MCP server; deferred tools are not counted', () => {
  const s = parseTranscriptFile(claudeSession(tmpDir()));
  const fixed = s.events.filter((e) => e.seq < 0);
  const servers = fixed.filter((e) => e.mcpServer).map((e) => e.mcpServer).sort();
  assert.deepEqual(servers, ['github', 'playwright']);
  assert.equal(s.deferredTools, 1);
  const fixedTotal = fixed.reduce((a, e) => a + e.tokens, 0);
  const shownBeforeFirstCall = s.events.filter((e) => e.seq >= 0 && e.seq < s.calls[0].seq).reduce((a, e) => a + e.tokens, 0);
  assert.equal(fixedTotal + shownBeforeFirstCall, s.calls[0].context, 'itemized + measured remainder = first call input');
});

test('Codex: shell reads become file reads, repeated token_count events are one call', () => {
  const s = parseTranscriptFile(codexSession(tmpDir()));
  assert.equal(s.source, 'codex');
  assert.equal(s.model, 'gpt-5.2-codex');
  assert.equal(s.project, 'api');
  assert.equal(s.contextWindow, 272000);
  assert.equal(s.calls.length, 3);
  assert.deepEqual([s.calls[1].input, s.calls[1].cacheRead], [3100, 9000], 'OpenAI input includes cached tokens; split them');
  const reads = s.events.filter((e) => e.category === 'file_read');
  assert.equal(reads.length, 2);
  assert.equal(reads[0].fileRef, 'src/orders.py');
  assert.equal(s.events.filter((e) => e.category === 'user').length, 1, 'AGENTS.md is injected context, not a prompt');
  assert.ok(s.events.some((e) => e.category === 'system_mcp' && e.mcpServer === 'linear'));
});

test('Antigravity: tool results match tool calls in order; checkpoints are compactions', () => {
  const s = parseTranscriptFile(antigravitySession(tmpDir()));
  assert.equal(s.source, 'antigravity');
  assert.equal(s.calls.length, 3);
  assert.equal(s.calls[1].context, 9500);
  const read = s.events.find((e) => e.category === 'file_read');
  assert.equal(read.fileRef, '/home/dev/site/style.css');
  assert.ok(!/Created At/.test(read.snippet));
  assert.equal(s.events.find((e) => e.category === 'tool_output').toolName, 'run_command');
  assert.equal(s.compactions.length, 1);
});

test('generic chat JSONL and format detection without a telling path', () => {
  const dir = tmpDir();
  const s = parseTranscriptFile(genericSession(dir));
  assert.equal(s.source, 'generic');
  assert.equal(s.events.filter((e) => e.category === 'user').length, 1);
  assert.equal(s.events.find((e) => e.category === 'file_read')?.fileRef, 'README.md');
  // A Claude Code transcript copied to a neutral folder is still recognized.
  const copy = path.join(dir, 'copied.jsonl');
  fs.copyFileSync(claudeSession(tmpDir()), copy);
  assert.equal(parseTranscriptFile(copy).source, 'claude-code');
});

test('an empty or all-garbage file parses to an empty session instead of throwing', () => {
  const dir = tmpDir();
  const f = path.join(dir, 'junk.jsonl');
  fs.writeFileSync(f, 'garbage\n\n{{{\n');
  const s = parseTranscriptFile(f);
  assert.equal(s.events.length, 0);
  assert.equal(s.parseStats.malformed, 2);
});

test('discovery: newest first, subagents opt-in, one copy per Antigravity conversation, chunks skipped', () => {
  const home = tmpDir();
  const projects = path.join(home, '.claude', 'projects', 'proj');
  const main = claudeSession(projects);
  const sub = path.join(projects, 's-1', 'subagents', 'agent-1.jsonl');
  fs.mkdirSync(path.dirname(sub), { recursive: true });
  fs.copyFileSync(main, sub);
  const brain = path.join(home, '.gemini', 'antigravity-cli');
  const full = antigravitySession(brain);
  const logs = path.dirname(full);
  fs.copyFileSync(full, path.join(logs, 'transcript.jsonl'));
  fs.mkdirSync(path.join(logs, 'chunks', 'transcript'), { recursive: true });
  fs.copyFileSync(full, path.join(logs, 'chunks', 'transcript', '00000000.jsonl'));
  const codexDir = path.join(home, '.codex', 'sessions', '2026', '12', '02');
  const codex = codexSession(codexDir);
  fs.utimesSync(codex, new Date(), new Date(Date.now() + 60000)); // newest

  const roots = [path.join(home, '.claude', 'projects'), path.join(home, '.codex', 'sessions'), path.join(brain, 'brain')];
  const files = findTranscripts({ roots }).map((f) => path.relative(home, f.path));
  assert.equal(files[0], path.relative(home, codex));
  assert.equal(files.length, 3);
  assert.ok(files.some((f) => f.endsWith('transcript_full.jsonl')));
  assert.ok(!files.some((f) => /subagents|chunks|[\\/]transcript\.jsonl$/.test(f)));
  assert.equal(findTranscripts({ roots, includeSubagents: true }).length, 4);

  const errors = [];
  const sessions = discoverLocalSessions(2, { roots, errors });
  assert.equal(sessions.length, 2);
  assert.deepEqual(errors, []);
});

test('shellReadTarget recognizes print-a-file commands only', () => {
  assert.equal(shellReadTarget("sed -n '1,200p' src/a.py"), 'src/a.py');
  assert.equal(shellReadTarget('cat README.md'), 'README.md');
  assert.equal(shellReadTarget('nl -ba src/x.ts | head -n 50'), 'src/x.ts');
  assert.equal(shellReadTarget('cat a.txt && rm -rf b'), null);
  assert.equal(shellReadTarget('npm test'), null);
});

test('promptTitle turns markup into a readable session name', () => {
  assert.equal(promptTitle('<command-name>/model</command-name>\n<command-args>opus</command-args>'), '/model opus');
  assert.equal(promptTitle('<USER_REQUEST> fix the build </USER_REQUEST>'), 'fix the build');
});
