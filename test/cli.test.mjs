import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, UsageError } from '../src/cli.mjs';
import { applyIgnoreRules, claudeDenyRules } from '../src/fix-ignore.mjs';
import { renderTerminalReport } from '../src/report.mjs';
import { renderDashboardHtml } from '../src/ui.mjs';
import { analyzeSession } from '../src/analyzer.mjs';
import { buildDemoSessions } from '../src/parsers.mjs';
import { tmpDir, claudeSession, codexSession } from './fixtures.mjs';

const BIN = fileURLToPath(new URL('../bin/context-xray.mjs', import.meta.url));

// Runs the CLI with HOME pointed at an empty folder, so the real machine's transcripts are never read.
function run(args, opts = {}) {
  const home = opts.home || tmpDir('cxr-home-');
  return spawnSync(process.execPath, [BIN, ...args], {
    encoding: 'utf8', timeout: 20000, cwd: opts.cwd, env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1' },
  });
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// ---------------------------------------------------------------------------
// Argument parsing

test('parseArgs: defaults, flags, values and a positional path', () => {
  const d = parseArgs([]);
  assert.equal(d.port, 4319);
  assert.equal(d.limit, 15);
  const o = parseArgs(['--cli', '--limit', '3', '--port=5000', 'some/dir', '--model', 'claude-opus-5-5', '--subagents']);
  assert.deepEqual([o.cli, o.limit, o.port, o.file, o.model, o.subagents], [true, 3, 5000, 'some/dir', 'claude-opus-5-5', true]);
  assert.equal(parseArgs(['--file', 'a.jsonl']).file, 'a.jsonl');
});

test('parseArgs: rejects unknown flags (with a suggestion), bad numbers and missing values', () => {
  assert.throws(() => parseArgs(['--jsno']), (e) => e instanceof UsageError && /did you mean --json/.test(e.message));
  assert.throws(() => parseArgs(['--port', 'abc']), /--port must be/);
  assert.throws(() => parseArgs(['--port', '70000']), /--port must be/);
  assert.throws(() => parseArgs(['--limit', '0']), /--limit must be/);
  assert.throws(() => parseArgs(['--file']), /needs a value/);
  assert.throws(() => parseArgs(['--file', '--cli']), /needs a value/);
  assert.throws(() => parseArgs(['a.jsonl', 'b.jsonl']), /Only one path/);
  assert.throws(() => parseArgs(['--demo', 'a.jsonl']), /cannot be used together/);
});

// ---------------------------------------------------------------------------
// End-to-end CLI

test('--help and --version', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--fix-ignore/);
  const version = run(['--version']);
  assert.equal(version.stdout.trim(), JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('an unknown flag exits 2 with a hint instead of being ignored', () => {
  const r = run(['--clii']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Unknown option --clii \(did you mean --cli\?\)/);
});

test('--demo --cli prints a report with fixes', () => {
  const r = run(['--demo', '--cli']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /refactor-oauth-middleware/);
  assert.match(r.stdout, /Top fixes/);
  assert.match(r.stdout, /MCP server "postgres" was loaded but never called/);
  assert.doesNotMatch(r.stdout, /\x1b\[/, 'no color codes when not a TTY');
});

test('--file analyzes one transcript; a folder analyzes every transcript in it', () => {
  const dir = tmpDir();
  const claude = claudeSession(dir);
  codexSession(dir);
  const one = run(['--file', claude, '--json']);
  assert.equal(one.status, 0, one.stderr);
  const reports = JSON.parse(one.stdout);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].usageSource, 'measured');
  const all = run([dir, '--json']);
  assert.equal(JSON.parse(all.stdout).length, 2);
});

test('--file rejects a missing path and a folder without transcripts', () => {
  const missing = run(['--file', path.join(tmpDir(), 'nope.jsonl'), '--cli']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /File not found/);
  const empty = run(['--file', tmpDir(), '--cli']);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /No \.jsonl transcripts found/);
});

test('with no local transcripts it says so on stderr and keeps --json output parseable', () => {
  const r = run(['--json']);
  assert.equal(r.status, 0);
  const reports = JSON.parse(r.stdout);
  assert.ok(reports.length > 0 && reports.every((s) => s.isDemo));
});

test('auto-discovery reads transcripts under HOME', () => {
  const home = tmpDir('cxr-home-');
  claudeSession(path.join(home, '.claude', 'projects', 'webapp'));
  const r = run(['--cli', '--limit', '1'], { home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Fix flaky login test/);
  assert.match(r.stderr, /Found 1 transcript/);
});

// ---------------------------------------------------------------------------
// --fix-ignore

test('--fix-ignore writes Claude Code deny rules and .cursorignore, and is idempotent', () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(npm test)'], deny: ['Read(./.env)'] } }));
  fs.writeFileSync(path.join(dir, '.cursorignore'), 'secrets/');
  const r = run(['--fix-ignore'], { cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const settings = JSON.parse(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'));
  assert.equal(settings.model, 'opus', 'other settings are kept');
  assert.deepEqual(settings.permissions.allow, ['Bash(npm test)']);
  assert.deepEqual(settings.permissions.deny, ['Read(./.env)', ...claudeDenyRules()]);
  assert.ok(settings.permissions.deny.includes('Read(**/package-lock.json)'));
  const ignore = fs.readFileSync(path.join(dir, '.cursorignore'), 'utf8');
  assert.match(ignore, /^secrets\/\n/);
  assert.match(ignore, /\npackage-lock\.json\n/);
  assert.ok(!fs.existsSync(path.join(dir, '.claudeignore')), 'Claude Code does not read .claudeignore');

  const again = run(['--fix-ignore'], { cwd: dir });
  assert.match(again.stdout, /already has all context-xray rules/);
  assert.equal(fs.readFileSync(path.join(dir, '.cursorignore'), 'utf8'), ignore);
});

test('--fix-ignore --dry-run writes nothing; invalid settings.json is left alone', () => {
  const dir = tmpDir();
  const changes = applyIgnoreRules(dir, { dryRun: true });
  assert.ok(changes.every((c) => c.added.length > 0));
  assert.deepEqual(fs.readdirSync(dir), []);

  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), '{ broken');
  const r = run(['--fix-ignore'], { cwd: dir });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, '.claude', 'settings.json'), 'utf8'), '{ broken');
});

// ---------------------------------------------------------------------------
// Rendering

test('terminal report renders every session type without throwing', () => {
  const reports = [
    ...buildDemoSessions().map((s) => analyzeSession(s)),
    analyzeSession({ id: 'e', name: 'empty', source: 'generic', model: 'unknown', events: [], calls: [], compactions: [] }),
  ];
  const text = renderTerminalReport(reports, { color: true, maxSessions: 10 });
  assert.match(text, /\x1b\[1m/);
  assert.match(text, /No avoidable bloat found/);
  assert.match(text, /3 sessions/);
});

test('dashboard HTML escapes transcript text that tries to close the script tag', () => {
  const [demo] = buildDemoSessions();
  demo.events.push({ seq: 999, turn: 4, category: 'user', label: '</script><img src=x onerror=alert(1)>', tokens: 5, chars: 20, snippet: '</script> ' });
  const html = renderDashboardHtml([analyzeSession(demo)]);
  const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
  assert.ok(!script.includes('</script>'));
  assert.ok(!script.includes(' '));
  new Function(script); // the embedded script must still parse
});

// ---------------------------------------------------------------------------
// Dashboard server

test('reports a busy port cleanly instead of crashing', async () => {
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const { port } = blocker.address();
  try {
    const r = run(['--demo', '--no-open', '--port', String(port)]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /already in use/);
    assert.doesNotMatch(r.stderr, /Unhandled 'error' event/);
  } finally {
    blocker.close();
  }
});

test('dashboard answers localhost and refuses other Host headers (DNS rebinding)', async () => {
  const port = await freePort();
  const get = (host, p = '/api/sessions') => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { host } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
  const child = spawn(process.execPath, [BIN, '--demo', '--no-open', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      child.stdout.once('data', resolve);
      child.once('exit', reject);
    });
    const ok = await get(`127.0.0.1:${port}`);
    assert.equal(ok.status, 200);
    assert.equal(JSON.parse(ok.body).length, 2);
    assert.equal((await get(`localhost:${port}`, '/')).status, 200);
    assert.equal((await get(`localhost:${port}`, '/nope')).status, 404);
    assert.equal((await get(`evil.example:${port}`)).status, 403);
  } finally {
    child.kill();
  }
});
