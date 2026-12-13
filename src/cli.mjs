export const DEFAULT_PORT = 4319;
export const DEFAULT_LIMIT = 15;

export const HELP = `
context-xray: see what filled your coding agent's context window, and what it cost.

Usage
  npx @glassboxlab/context-xray [options] [path]

  With no options it scans your local Claude Code, Codex and Antigravity
  transcripts and opens a dashboard on http://127.0.0.1:4319. Nothing leaves
  your machine.

Input
  [path], --file <path>   Analyze one transcript (.jsonl) or every transcript in a folder
  --demo                  Use two built-in sample sessions (no local logs needed)
  --limit <n>             How many of the newest sessions to load (default: ${DEFAULT_LIMIT})
  --subagents             Also load Claude Code subagent transcripts

Output
  --cli                   Print a terminal report instead of starting the dashboard
  --json                  Print the full analysis as JSON (for scripts and agents)
  --model <name>          Price every session as this model (e.g. claude-opus-5-5)
  --port <n>              Dashboard port (default: ${DEFAULT_PORT})
  --no-open               Start the dashboard without opening a browser
  --no-color              Plain terminal output (also honors NO_COLOR)

Fix
  --fix-ignore            Stop agents reading lockfiles and build output in this folder:
                          adds Read deny rules to .claude/settings.json and
                          patterns to .cursorignore
  --dry-run               With --fix-ignore: show the changes without writing

  -h, --help              Show this help
  -v, --version           Show the version

Examples
  npx @glassboxlab/context-xray --demo
  npx @glassboxlab/context-xray --cli --limit 5
  npx @glassboxlab/context-xray ~/.claude/projects/my-app --cli
  npx @glassboxlab/context-xray --file session.jsonl --json > report.json
`;

const BOOLEAN_FLAGS = {
  '--demo': 'demo',
  '--cli': 'cli',
  '--json': 'json',
  '--no-open': 'noOpen',
  '--no-color': 'noColor',
  '--fix-ignore': 'fixIgnore',
  '--dry-run': 'dryRun',
  '--subagents': 'subagents',
  '--help': 'help',
  '-h': 'help',
  '--version': 'version',
  '-v': 'version',
};

const VALUE_FLAGS = new Set(['--port', '--file', '--limit', '--model']);

export class UsageError extends Error {}

/** Parses argv (without node and script) into options. Throws UsageError on bad input. */
export function parseArgs(argv) {
  const opts = {
    demo: false, cli: false, json: false, noOpen: false, noColor: false, fixIgnore: false, dryRun: false,
    subagents: false, help: false, version: false, port: DEFAULT_PORT, file: null, limit: DEFAULT_LIMIT, model: null,
  };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let value;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 0) {
      value = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (BOOLEAN_FLAGS[arg]) {
      if (value !== undefined) throw new UsageError(`${arg} does not take a value`);
      opts[BOOLEAN_FLAGS[arg]] = true;
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      if (value === undefined) {
        value = argv[i + 1];
        if (value === undefined || (value.startsWith('-') && value.length > 1)) throw new UsageError(`${arg} needs a value`);
        i++;
      }
      if (arg === '--port') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1 || n > 65535) throw new UsageError(`--port must be a number from 1 to 65535 (got "${value}")`);
        opts.port = n;
      } else if (arg === '--limit') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) throw new UsageError(`--limit must be a positive whole number (got "${value}")`);
        opts.limit = n;
      } else if (arg === '--file') {
        opts.file = value;
      } else if (arg === '--model') {
        opts.model = value;
      }
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const hint = suggest(arg);
      throw new UsageError(`Unknown option ${arg}${hint ? ` (did you mean ${hint}?)` : ''}`);
    }
    if (opts.file) throw new UsageError(`Only one path can be given (got "${opts.file}" and "${arg}")`);
    opts.file = arg;
  }
  if (opts.demo && opts.file) throw new UsageError('--demo and a path cannot be used together');
  return opts;
}

function suggest(arg) {
  const all = [...Object.keys(BOOLEAN_FLAGS), ...VALUE_FLAGS].filter((f) => f.startsWith('--'));
  let best = null;
  let bestD = 3;
  for (const f of all) {
    const d = distance(arg, f);
    if (d < bestD) {
      best = f;
      bestD = d;
    }
  }
  return best;
}

function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}
