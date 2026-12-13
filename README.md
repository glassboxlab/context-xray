# Context-Xray

**See what is actually eating your Claude Code, Codex and Antigravity context window, and your API bill.**

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-38bdf8.svg)](package.json)
[![Node >= 18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)
[![English / 中文](https://img.shields.io/badge/docs-中文-orange.svg)](README_CN.md)

> **100% local · Zero dependencies · Flamegraph + fixes with a price tag**
> Stop guessing why an agent session hit compaction or burned through your budget. One command reads the transcripts your agent already writes to disk and shows every MCP schema, repeated file read, accidental `package-lock.json` read and noisy test log, with what fixing each one would save.

---

<p align="center"><img src="assets/demo.gif" alt="context-xray demo: flamegraph of a Claude Code session, click a block to inspect it" width="768"></p>

## Quick Start (30 seconds)

Nothing to install: `npx` downloads and runs it (Node 18+).

```bash
# Scan your local Claude Code / Codex / Antigravity sessions and open the dashboard
npx @glassboxlab/context-xray

# Try it with two sample sessions (no local logs needed)
npx @glassboxlab/context-xray --demo

# Terminal report instead of a browser (SSH, CI)
npx @glassboxlab/context-xray --cli

# One transcript, or every transcript in a folder
npx @glassboxlab/context-xray --file ~/.claude/projects/my-app/session.jsonl
npx @glassboxlab/context-xray ~/.claude/projects/my-app --cli
```

Or run from source:

```bash
git clone https://github.com/glassboxlab/context-xray.git
cd context-xray
npm run demo
```

## What It Catches

Every finding says what to change and how many tokens (and dollars, at list prices) it would have saved in that session.

| Finding | What Context-Xray checks | Suggested fix |
| :--- | :--- | :--- |
| **Unused MCP servers** | A server's tool schemas were sent with every request, but none of its tools was called | `claude mcp remove <name>`, or add the server only to the projects that use it |
| **Fixed overhead** | Size of the system prompt + tool schemas that every request starts with, measured from the first API call | `/context` in Claude Code shows the breakdown |
| **Lockfiles / build output** | Reads of `package-lock.json`, `yarn.lock`, `dist/`, `*.min.js`, ... | Read deny rules in `.claude/settings.json` (`--fix-ignore` writes them) |
| **Repeated file reads** | The same file (and line range) read again with no edit to it in between | Refer back to the earlier read, or read a line range |
| **Large file reads** | A single read over ~12k tokens | grep first, then read with offset/limit |
| **Noisy tool output** | A single command or MCP tool output over ~8k tokens | `\| tail -n 80`, quiet reporters, or write to a file and grep it |
| **Compactions** | How often the context filled up and was summarized | One task per session |

## Measured vs. estimated

Agents write their transcripts as JSONL. Where those files record API usage (Claude Code, Codex and Antigravity all do), context-xray reports real numbers:

- **Peak context**: the largest input (including cache reads and writes) of any API call in the session.
- **Cost**: each call's input, cache-write (5-minute and 1-hour), cache-read and output tokens at that model's list price. When a Claude Code transcript contains Claude Code's own cost tally, it is shown next to it (that tally also includes subagents).
- **Fixed overhead**: the system prompt and tool schemas are not in the transcript, so they are measured as the first call's input minus the transcript text sent with it. Newer Claude Code versions record the tool definitions; then the overhead is itemized per MCP server.

Sizes of single items (one file read, one tool output) are **estimated** from the text at ~4 characters per token (~1.7 for CJK). Images count as ~1.6k tokens each, not as their base64 size. The dashboard tags every number as *measured* or *estimated*.

"Re-sent" is an item's size times the number of later API calls that carried it, until a compaction dropped it. It is why a 10k-token log costs far more than 10k tokens.

## Options

```
  [path], --file <path>   Analyze one transcript (.jsonl) or every transcript in a folder
  --demo                  Use two built-in sample sessions (no local logs needed)
  --limit <n>             How many of the newest sessions to load (default: 15)
  --subagents             Also load Claude Code subagent transcripts
  --cli                   Print a terminal report instead of starting the dashboard
  --json                  Print the full analysis as JSON (for scripts and agents)
  --model <name>          Price every session as this model (e.g. claude-opus-5-5)
  --port <n>              Dashboard port (default: 4319)
  --no-open               Start the dashboard without opening a browser
  --no-color              Plain terminal output (also honors NO_COLOR)
  --fix-ignore            Add Read deny rules to .claude/settings.json and patterns to .cursorignore
  --dry-run               With --fix-ignore: show the changes without writing
```

`--fix-ignore` works on the current folder. Claude Code does not read a `.claudeignore` file; it keeps files out of context through `permissions.deny` rules such as `Read(**/package-lock.json)`, so that is what gets added. Existing settings are kept, and running it twice changes nothing.

## Where it looks

| Agent | Transcripts |
| :--- | :--- |
| Claude Code | `~/.claude/projects/*/*.jsonl` (subagents in `*/subagents/` with `--subagents`) |
| Codex CLI | `~/.codex/sessions/**/rollout-*.jsonl`, `~/.codex/archived_sessions/` |
| Antigravity | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript_full.jsonl` |
| Anything else | `--file` with any chat-style JSONL (`{"role": ..., "content": ...}` per line) |

The format is detected from the records, so a transcript copied elsewhere still parses. Unknown record types are skipped and a line cut off mid-write is ignored, so a new agent version means missing detail at worst, not a crash. Files are streamed in chunks, so large transcripts do not need to fit in memory.

## Privacy

Everything runs on your machine. The dashboard listens on `127.0.0.1` only, refuses requests addressed to any other host name (DNS rebinding), and the page makes no network requests. Nothing is uploaded.

## Use as an Agent Skill

Drop [SKILL.md](SKILL.md) into `.claude/skills/context-xray/` or `.agents/skills/context-xray/` so your coding agent can audit its own context use on demand.

## Development

```bash
npm test          # node:test, no dependencies
npm run demo
```

`src/formats/` has one parser per agent, `src/analyzer.mjs` turns a parsed session into the report and its findings, and `src/pricing.mjs` holds the price table (pull requests that update a price are welcome). Tests build synthetic transcripts in `test/fixtures.mjs`.

## License

MIT © GlassBox Lab. Built alongside **`demo-director`** and **`Easy Meeting Notes`**.
