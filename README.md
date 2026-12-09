# Context-Xray

**See what is actually eating your Claude Code, Codex, Cursor, and Antigravity context window — and your API bill.**

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-38bdf8.svg)](package.json)
[![Node >= 18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)
[![English / 中文](https://img.shields.io/badge/docs-中文-orange.svg)](README_CN.md)

> **100% local · Zero dependencies · Instant flamegraph & bloat diagnostics**
> Stop guessing why a 10-minute agent session hit compaction or burned $12. Run one command to X-ray every MCP schema, accidental `package-lock.json` read, repeated file read, and noisy bash log.

---

<!-- Replace with your 15-second demo GIF recorded with demo-director! -->
<p align="center"><img src="assets/demo.gif" alt="context-xray demo: flamegraph of a Claude Code session, click a block to inspect it" width="768"></p>

## Quick Start (30 seconds)

Not yet published to npm (the npm name `context-xray` belongs to an unrelated package), so `npx` runs it straight from this GitHub repo:

```bash
# Auto-scan your local Claude Code / Codex / Antigravity sessions & open dashboard
npx github:glassboxlab/context-xray

# Try it immediately with realistic sample sessions (no local logs needed)
npx github:glassboxlab/context-xray --demo

# Terminal-only summary (great for SSH or CI)
npx github:glassboxlab/context-xray --cli

# Inspect a specific JSONL transcript
npx github:glassboxlab/context-xray --file ~/.claude/projects/my-app/session.jsonl
```

Or run locally from source:

```bash
git clone https://github.com/glassboxlab/context-xray.git
cd context-xray
npm run demo
```

## What It Catches Automatically

| Bloat Pattern | Why It Hurts | What Context-Xray Shows |
| :--- | :--- | :--- |
| **MCP Schema Overhead** | 3–4 MCP servers silently inject 30k–60k tokens *every single turn* | Exact % of context eaten by tool schemas + pruning recommendation |
| **Repeated File Reads** | Agents often re-read the same 800-line file 3–5 times | Flags duplicate reads and calculates avoidable token waste |
| **Lockfile / Build Dumps** | Reading `package-lock.json` or `dist/` blows up context instantly | High-severity alert + `.claudeignore` / `.cursorignore` fix |
| **Noisy Test/Build Logs** | 500 lines of stack traces stay in context for all future turns | Highlights turn spikes on the growth curve |

## Why Context-Xray?

| Feature | Context-Xray | Cloud Observability (LangSmith / Helicone) | Raw Billing Dashboard |
| :--- | :---: | :---: | :---: |
| **100% Local & Private (Zero Upload)** | ✅ | ❌ | ❌ |
| **Zero Dependencies (`npx` in <1s)** | ✅ | ❌ | N/A |
| **Context Flamegraph + Growth Curve** | ✅ | ⚠️ Partial | ❌ |
| **Actionable Bloat Diagnostics** | ✅ | ❌ | ❌ |
| **Works with Claude Code / Codex / Antigravity** | ✅ | ⚠️ Proxy needed | ❌ |

## Use as an Agent Skill

Drop [SKILL.md](SKILL.md) into `.claude/skills/context-xray/` or `.agents/skills/context-xray/` so your coding agent can audit and optimize its own context bloat on demand.

## License

MIT © GlassBox Lab — Built alongside **`demo-director`** and **`Easy Meeting Notes`**.
