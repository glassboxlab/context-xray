#!/usr/bin/env node
import http from 'node:http';
import { exec } from 'node:child_process';
import fs from 'node:fs';
import { discoverLocalSessions, parseTranscriptFile, buildDemoSessions } from '../src/parsers.mjs';
import { analyzeSession, CATEGORY_META } from '../src/analyzer.mjs';
import { renderDashboardHtml } from '../src/ui.mjs';

const args = process.argv.slice(2);
const flags = {
  demo: args.includes('--demo'),
  cli: args.includes('--cli'),
  json: args.includes('--json'),
  noOpen: args.includes('--no-open'),
  fixIgnore: args.includes('--fix-ignore'),
  help: args.includes('--help') || args.includes('-h'),
  port: 4319,
  file: null,
};

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port' && args[i + 1]) flags.port = Number(args[i + 1]) || 4319;
  if (args[i] === '--file' && args[i + 1]) flags.file = args[i + 1];
}

if (flags.help) {
  console.log(`
context-xray — Local flamegraph & token-burn profiler for AI coding agents

Usage:
  npx @glassboxlab/context-xray                    Auto-scan ~/.claude, ~/.codex, ~/.gemini & open dashboard
  npx @glassboxlab/context-xray --demo             Launch dashboard with realistic sample sessions
  npx @glassboxlab/context-xray --file <path>      Inspect a specific JSONL session transcript
  npx @glassboxlab/context-xray --cli              Print terminal summary (no browser server)
  npx @glassboxlab/context-xray --json             Output full JSON analysis to stdout
  npx @glassboxlab/context-xray --fix-ignore       Create/update .claudeignore & .cursorignore to block lockfiles/builds
  npx @glassboxlab/context-xray --port 4319        Custom local port (default: 4319)
  npx @glassboxlab/context-xray --no-open          Start server without auto-opening browser
`);
  process.exit(0);
}

if (flags.fixIgnore) {
  const rules = [
    '# Added by context-xray to prevent accidental context bloat',
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'Cargo.lock',
    'poetry.lock',
    'dist/',
    'build/',
    '.next/',
    'coverage/',
    '*.min.js',
    '*.map',
  ];
  for (const fname of ['.claudeignore', '.cursorignore']) {
    const existing = fs.existsSync(fname) ? fs.readFileSync(fname, 'utf8') : '';
    const toAdd = rules.filter((r) => !existing.includes(r));
    if (toAdd.length) {
      const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
      fs.writeFileSync(fname, existing + prefix + toAdd.join('\n') + '\n');
      console.log(`Updated ${fname} (+${toAdd.length} bloat-prevention rules)`);
    } else {
      console.log(`${fname} already contains all context-xray rules.`);
    }
  }
  process.exit(0);
}

let rawSessions = [];
if (flags.demo) {
  rawSessions = buildDemoSessions();
} else if (flags.file) {
  if (!fs.existsSync(flags.file) || !fs.statSync(flags.file).isFile()) {
    console.error(`Error: File not found: ${flags.file}`);
    process.exit(1);
  }
  rawSessions = [parseTranscriptFile(flags.file)];
} else {
  rawSessions = discoverLocalSessions(15);
  if (rawSessions.length === 0) {
    console.log('No local Claude Code / Codex / Antigravity JSONL sessions found. Falling back to --demo mode.');
    rawSessions = buildDemoSessions();
  }
}

const analyzed = rawSessions.map((s) => analyzeSession(s));

if (flags.json) {
  console.log(JSON.stringify(analyzed, null, 2));
  process.exit(0);
}

if (flags.cli) {
  for (const s of analyzed.slice(0, 5)) {
    console.log(`\n══════════════════════════════════════════════════════════════`);
    console.log(`  ${s.name}  [${s.source}]  Grade: ${s.grade} (${s.healthScore}/100)`);
    console.log(`  Peak: ${s.totalTokens.toLocaleString()} tok | Waste: ${s.wastePct}% (~${s.estimatedWasteTokens.toLocaleString()} tok) | Est: $${s.estimatedCostUsd}`);
    console.log(`──────────────────────────────────────────────────────────────`);
    for (const [k, v] of Object.entries(s.byCategory)) {
      if (v.tokens === 0) continue;
      const bar = '█'.repeat(Math.max(1, Math.round(v.pct / 3)));
      console.log(`  ${CATEGORY_META[k].short.padEnd(10)} ${bar.padEnd(34)} ${String(v.pct + '%').padStart(6)} (${v.tokens.toLocaleString()} tok)`);
    }
    if (s.diagnostics.length) {
      console.log(`  Top Bloat Fixes:`);
      for (const d of s.diagnostics.slice(0, 3)) {
        console.log(`   • ${d.title} (~${d.wastedTokens.toLocaleString()} tok)`);
        console.log(`     → ${d.fix}`);
      }
    }
  }
  process.exit(0);
}

const html = renderDashboardHtml(analyzed);
const server = http.createServer((req, res) => {
  // Only answer requests addressed to this machine by name, so a web page cannot read transcripts through DNS rebinding.
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('forbidden');
    return;
  }
  if (req.url === '/api/sessions') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(analyzed));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Error: port ${flags.port} is already in use. Try --port <another port>.`);
  } else {
    console.error(`Error: ${err.message}`);
  }
  process.exit(1);
});

server.listen(flags.port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${flags.port}`;
  console.log(`\n  Context-Xray running at ${url}`);
  console.log(`  Loaded ${analyzed.length} session(s) · 100% local · Press Ctrl+C to stop.\n`);
  if (!flags.noOpen) {
    const cmd = process.platform === 'darwin' ? `open "${url}"` : process.platform === 'win32' ? `start "${url}"` : `xdg-open "${url}"`;
    exec(cmd);
  }
});
