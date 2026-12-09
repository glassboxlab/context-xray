---
name: context-xray
description: Audit your own coding-agent session for token burn, MCP schema bloat, repeated file reads, and noisy tool outputs using context-xray.
---

# Context-Xray Agent Skill

Use this skill whenever the user asks why a coding-agent session is slow, expensive, or hitting context compaction, or asks to optimize their `.claude` / `.cursor` / MCP setup.

## Workflow
1. Run the zero-dependency CLI summary on local sessions:
   ```bash
   npx github:glassboxlab/context-xray --cli
   ```
   Or target a specific transcript file:
   ```bash
   npx github:glassboxlab/context-xray --file /path/to/transcript.jsonl --json
   ```
2. Inspect the top `diagnostics` returned:
   - **MCP Schema Bloat:** Recommend disabling unused MCP servers in the workspace config.
   - **Repeated File Reads:** Suggest adding a short architecture map or reading targeted line ranges.
   - **Lockfile / Build Artifact Reads:** Add `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `dist/`, and `build/` to `.claudeignore` / `.cursorignore`.
   - **Noisy Command Outputs:** Pipe test/build commands through `| tail -n 80` or compact reporters.
3. Present a concise before/after savings estimate in tokens and USD.
