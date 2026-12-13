---
name: context-xray
description: Audit your own coding-agent session for token burn, MCP schema bloat, repeated file reads, and noisy tool outputs using context-xray.
---

# Context-Xray Agent Skill

Use this skill whenever the user asks why a coding-agent session is slow, expensive, or hitting context compaction, or asks to optimize their `.claude` / `.cursor` / MCP setup.

## Workflow
1. Run the zero-dependency CLI report on the newest local sessions:
   ```bash
   npx @glassboxlab/context-xray --cli --limit 5
   ```
   Or analyze one transcript as JSON:
   ```bash
   npx @glassboxlab/context-xray --file /path/to/transcript.jsonl --json
   ```
2. Read the `diagnostics` of each session. Each has `type`, `title`, `detail`, `fix`, `wastedTokens`, `resentTokens` and `savingsUsd`:
   - **`mcp_bloat`** (an MCP server was loaded but never called): suggest `claude mcp remove <name>`, or adding the server only to the projects that use it.
   - **`fixed_overhead`**: suggest running `/context` in Claude Code to see what the per-request overhead is made of.
   - **`lockfile_read` / `generated_read`**: run `npx @glassboxlab/context-xray --fix-ignore` in the project (adds `Read(...)` deny rules to `.claude/settings.json` and patterns to `.cursorignore`; add `--dry-run` to preview).
   - **`repeated_read` / `large_read`**: read targeted line ranges, or keep a short architecture map in CLAUDE.md / AGENTS.md.
   - **`noisy_output`**: pipe test/build commands through `| tail -n 80` or a compact reporter.
   - **`compaction`**: keep one task per session.
3. Report the fixes with their savings. Say which numbers are measured (`usageSource: "measured"`: API calls, peak context, cost) and which are estimated (per-item sizes from transcript text).
