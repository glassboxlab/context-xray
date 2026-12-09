# Context-Xray（上下文透视镜）

**一键看清到底是谁吃光了你的 Claude Code / Codex / Antigravity 上下文窗口和 Token 账单。**

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/依赖数-0-38bdf8.svg)](package.json)
[![English](https://img.shields.io/badge/docs-English-blue.svg)](README.md)

> **100% 本地运行 · 零第三方依赖 · 秒开交互式 Token 火焰图与膨胀诊断**
> 每次用 AI 写代码没聊几轮就触发上下文压缩、账单莫名飙升？一条命令直接把隐藏的 MCP Schema 膨胀、重复读文件、误读 `package-lock.json` 和冗长测试日志全扒出来。


<p align="center"><img src="assets/demo.gif" alt="context-xray 演示：Claude Code 会话的 Token 火焰图，点击色块查看详情" width="768"></p>

---

## 30 秒极速上手

尚未发布到 npm（npm 上的 `context-xray` 是另一个无关的包），所以 `npx` 直接从本 GitHub 仓库运行：

```bash
# 自动扫描本机 Claude Code / Codex / Antigravity 会话日志并打开看板
npx github:glassboxlab/context-xray

# 无需本地日志，直接体验内置演示数据
npx github:glassboxlab/context-xray --demo

# 纯终端输出摘要（适合 SSH 或脚本）
npx github:glassboxlab/context-xray --cli

# 指定分析单个 JSONL 日志文件
npx github:glassboxlab/context-xray --file ~/.claude/projects/my-app/session.jsonl
```

从源码运行：

```bash
git clone https://github.com/glassboxlab/context-xray.git
cd context-xray
npm run demo
```

## 核心功能

- **交互式上下文火焰图**：按 `MCP/System`、`文件读取`、`工具输出`、`思考过程`、`对话内容` 拆分每个事件，点击色块即可查看原始内容片段。
- **逐轮上下文增长曲线**：直观定位哪一轮对话导致 Token 暴涨。
- **自动诊断与省钱建议**：
  - 检出 **MCP 工具定义过重**（很多时候 30%–50% 的上下文都是未使用的 MCP Schema）
  - 检出 **同一文件被反复全量读取**
  - 检出 **误读 `package-lock.json` / 构筑产物**
  - 检出 **超长测试/终端日志污染上下文**
- **一键复制 Markdown 诊断报告**，支持切换 Claude / GPT / Gemini / DeepSeek 计价模型。

## 作为 Agent Skill 使用

将本仓库的 [SKILL.md](SKILL.md) 放入 `.claude/skills/context-xray/` 或 `.agents/skills/context-xray/`，即可直接让 AI 编程助手自我体检并清理臃肿的上下文配置。

## 开源协议

MIT © GlassBox Lab（透明盒实验室）
