# Context-Xray（上下文透视镜）

**一键看清到底是谁吃光了你的 Claude Code / Codex / Antigravity 上下文窗口和 Token 账单。**

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/依赖数-0-38bdf8.svg)](package.json)
[![English](https://img.shields.io/badge/docs-English-blue.svg)](README.md)

> **100% 本地运行 · 零第三方依赖 · 火焰图 + 标好价格的优化建议**
> 用 AI 写代码没聊几轮就触发上下文压缩、账单莫名飙升？一条命令读取 Agent 本来就写在本地的会话日志，把 MCP Schema 膨胀、重复读文件、误读 `package-lock.json` 和冗长测试日志全扒出来，并算出每一项修掉能省多少。

<p align="center"><img src="assets/demo.gif" alt="context-xray 演示：Claude Code 会话的 Token 火焰图，点击色块查看详情" width="768"></p>

---

## 30 秒极速上手

无需安装，`npx` 会自动下载运行（需要 Node 18+）：

```bash
# 自动扫描本机 Claude Code / Codex / Antigravity 会话日志并打开看板
npx @glassboxlab/context-xray

# 无需本地日志，直接体验内置演示数据
npx @glassboxlab/context-xray --demo

# 纯终端报告（适合 SSH 或 CI）
npx @glassboxlab/context-xray --cli

# 分析单个日志文件，或一个文件夹里的所有日志
npx @glassboxlab/context-xray --file ~/.claude/projects/my-app/session.jsonl
npx @glassboxlab/context-xray ~/.claude/projects/my-app --cli
```

从源码运行：

```bash
git clone https://github.com/glassboxlab/context-xray.git
cd context-xray
npm run demo
```

## 能查出什么

每条诊断都会写明该怎么改，以及在这个会话里能省下多少 Token（按官方标价折算成美元）。

| 问题 | 检查方式 | 建议 |
| :--- | :--- | :--- |
| **没用到的 MCP 服务** | 某个服务的工具定义每次请求都在发送，但整个会话一次都没调用 | `claude mcp remove <name>`，或只在需要的项目里添加 |
| **固定开销** | 每次请求都带着的系统提示词 + 工具定义有多大（由第一次 API 调用实测） | 在 Claude Code 里用 `/context` 查看明细 |
| **锁文件 / 构建产物** | 读取了 `package-lock.json`、`yarn.lock`、`dist/`、`*.min.js` 等 | 在 `.claude/settings.json` 里加 Read 拒绝规则（`--fix-ignore` 自动写入） |
| **重复读文件** | 同一文件（同一行范围）在没有被修改的情况下又被读了一次 | 引用之前读到的内容，或只读需要的行 |
| **超大文件读取** | 单次读取超过约 12k Token | 先 grep，再用 offset/limit 读局部 |
| **冗长工具输出** | 单条命令或 MCP 工具输出超过约 8k Token | `\| tail -n 80`、安静模式，或写入文件再 grep |
| **上下文压缩** | 上下文被填满并压缩了几次 | 一个任务一个会话 |

## 实测值与估算值

Agent 会把会话写成 JSONL 日志。日志里有 API 用量记录时（Claude Code、Codex、Antigravity 都有），context-xray 直接报告真实数字：

- **峰值上下文**：会话中单次 API 调用的最大输入（含缓存读写）。
- **花费**：每次调用的输入、缓存写入（5 分钟与 1 小时两档）、缓存读取和输出 Token，按对应模型的官方标价计算。如果 Claude Code 日志里有它自己的费用统计，会一并显示（该统计包含子 Agent）。
- **固定开销**：系统提示词和工具定义不在日志里，所以用"第一次调用的输入 − 随之发送的日志文本"来测量。新版 Claude Code 会记录工具定义，此时会按 MCP 服务逐项列出。

单个条目（一次读文件、一条工具输出）的大小是按文本**估算**的：约 4 个字符 1 个 Token（中日韩文字约 1.7 个字符）。图片按每张约 1.6k Token 计，而不是按 base64 长度。看板上每个数字都标明了"实测"或"估算"。

"重复发送"（Re-sent）= 条目大小 × 之后带着它的 API 调用次数（直到被压缩掉）。这就是为什么一段 10k Token 的日志实际花费远不止 10k Token。

## 参数

```
  [path], --file <path>   分析单个 .jsonl 日志，或文件夹里的所有日志
  --demo                  使用两个内置示例会话（无需本地日志）
  --limit <n>             加载最近的多少个会话（默认 15）
  --subagents             同时加载 Claude Code 子 Agent 日志
  --cli                   输出终端报告，不启动看板
  --json                  输出完整的 JSON 分析结果（适合脚本和 Agent）
  --model <name>          统一按某个模型计价（如 claude-opus-5-5）
  --port <n>              看板端口（默认 4319）
  --no-open               启动看板但不自动打开浏览器
  --no-color              终端输出不带颜色（也支持 NO_COLOR 环境变量）
  --fix-ignore            向 .claude/settings.json 添加 Read 拒绝规则，并更新 .cursorignore
  --dry-run               与 --fix-ignore 一起使用：只显示改动，不写入
```

`--fix-ignore` 作用于当前文件夹。Claude Code 不读取 `.claudeignore` 文件，它通过 `permissions.deny` 规则（例如 `Read(**/package-lock.json)`）把文件挡在上下文之外，所以写入的是这类规则。已有设置会保留，重复运行不会重复添加。

## 读取位置

| Agent | 日志位置 |
| :--- | :--- |
| Claude Code | `~/.claude/projects/*/*.jsonl`（子 Agent 日志在 `*/subagents/`，需加 `--subagents`） |
| Codex CLI | `~/.codex/sessions/**/rollout-*.jsonl`、`~/.codex/archived_sessions/` |
| Antigravity | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript_full.jsonl` |
| 其他 | 用 `--file` 指定任意对话格式的 JSONL（每行 `{"role": ..., "content": ...}`） |

日志格式根据内容自动识别，拷贝到别处的日志也能解析。不认识的记录类型会被跳过，写到一半被截断的最后一行会被忽略；Agent 升级后最多是少些细节，不会崩溃。文件按块流式读取，大日志无需整个装进内存。

## 隐私

所有分析都在本机完成。看板只监听 `127.0.0.1`，拒绝 Host 不是本机的请求（防 DNS 重绑定），页面本身不发任何网络请求，不上传任何数据。

## 作为 Agent Skill 使用

将本仓库的 [SKILL.md](SKILL.md) 放入 `.claude/skills/context-xray/` 或 `.agents/skills/context-xray/`，即可让 AI 编程助手按需检查自己的上下文使用情况。

## 开发

```bash
npm test          # 使用 node:test，无依赖
npm run demo
```

`src/formats/` 里每个 Agent 一个解析器，`src/analyzer.mjs` 生成报告与诊断，`src/pricing.mjs` 是价格表（欢迎提交更新价格的 PR）。测试用的合成日志在 `test/fixtures.mjs`。

## 开源协议

MIT © GlassBox Lab（透明盒实验室）
