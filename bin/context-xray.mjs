#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, HELP, UsageError } from '../src/cli.mjs';
import { discoverLocalSessions, findTranscripts, parseTranscriptFile, buildDemoSessions, defaultRoots } from '../src/parsers.mjs';
import { analyzeSession } from '../src/analyzer.mjs';
import { renderTerminalReport, tildify, usd } from '../src/report.mjs';
import { applyIgnoreRules } from '../src/fix-ignore.mjs';
import { startDashboard } from '../src/server.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function fail(message, code = 1) {
  console.error(`context-xray: ${message}`);
  process.exit(code);
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) fail(`${err.message}\nRun "npx @glassboxlab/context-xray --help" for usage.`, 2);
  throw err;
}

if (opts.help) {
  console.log(HELP);
  process.exit(0);
}
if (opts.version) {
  console.log(pkg.version);
  process.exit(0);
}

// Progress and notices go to stderr so --json output stays parseable.
const note = (msg) => {
  if (!opts.json) console.error(msg);
};

if (opts.fixIgnore) {
  let changes;
  try {
    changes = applyIgnoreRules(process.cwd(), { dryRun: opts.dryRun });
  } catch (err) {
    fail(err.message);
  }
  for (const c of changes) {
    const rel = path.relative(process.cwd(), c.file) || c.file;
    if (!c.added.length) console.log(`${rel}: already has all context-xray rules`);
    else console.log(`${opts.dryRun ? 'Would add' : c.created ? 'Created' : 'Updated'} ${rel} (+${c.added.length}): ${c.added.join(', ')}`);
  }
  if (opts.dryRun) console.log('Dry run: nothing was written.');
  process.exit(0);
}

function loadSessions() {
  if (opts.demo) return { sessions: buildDemoSessions(), demo: true };
  if (opts.file) {
    let stat;
    try {
      stat = fs.statSync(opts.file);
    } catch {
      fail(`File not found: ${opts.file}`);
    }
    if (stat.isFile()) {
      try {
        return { sessions: [parseTranscriptFile(opts.file)] };
      } catch (err) {
        fail(`Could not read ${opts.file}: ${err.message}`);
      }
    }
    if (!stat.isDirectory()) fail(`File not found: ${opts.file}`);
    const files = findTranscripts({ roots: [opts.file], includeSubagents: opts.subagents });
    if (!files.length) fail(`No .jsonl transcripts found in ${opts.file}`);
    const errors = [];
    const sessions = discoverLocalSessions(opts.limit, { files, errors });
    reportErrors(errors);
    if (!sessions.length) fail(`None of the transcripts in ${opts.file} could be analyzed`);
    return { sessions };
  }

  const files = findTranscripts({ includeSubagents: opts.subagents });
  if (!files.length) {
    note('No Claude Code, Codex or Antigravity transcripts found in:');
    for (const r of defaultRoots()) note(`  ${tildify(r)}`);
    note('Showing the demo sessions instead. Point at a transcript with --file <path>.\n');
    return { sessions: buildDemoSessions(), demo: true };
  }
  note(`Found ${files.length} transcript${files.length === 1 ? '' : 's'}; analyzing the newest ${Math.min(opts.limit, files.length)}...`);
  const errors = [];
  const sessions = discoverLocalSessions(opts.limit, { files, errors });
  reportErrors(errors);
  if (!sessions.length) fail('Found transcripts, but none could be analyzed. Please open an issue with the agent and version you use.');
  return { sessions };
}

function reportErrors(errors) {
  if (!errors.length) return;
  note(`Skipped ${errors.length} file${errors.length === 1 ? '' : 's'} that could not be read:`);
  for (const e of errors.slice(0, 3)) note(`  ${tildify(e.path)}: ${e.message}`);
}

const { sessions, demo } = loadSessions();
const reports = sessions.map((s) => analyzeSession(s, opts.model));

if (opts.json) {
  process.stdout.write(JSON.stringify(reports, null, 2) + '\n');
} else if (opts.cli) {
  const color = !opts.noColor && !process.env.NO_COLOR && Boolean(process.stdout.isTTY);
  process.stdout.write(renderTerminalReport(reports, { color }));
  if (demo) note('This was demo data. Run without --demo to analyze your own sessions.');
} else {
  startDashboard(reports, { port: opts.port, open: !opts.noOpen }).then(
    (url) => {
      const save = reports.reduce((a, s) => a + s.potentialSavingsUsd, 0);
      console.log(`\n  context-xray is running at ${url}`);
      console.log(`  ${reports.length} session${reports.length === 1 ? '' : 's'}${demo ? ' (demo data)' : ''} · ~${usd(save)} avoidable · 100% local · Ctrl+C to stop\n`);
    },
    (err) => {
      if (err.code === 'EADDRINUSE') fail(`port ${opts.port} is already in use. Try --port <another port>.`);
      fail(err.message);
    }
  );
}
