import {
  flattenContent, safeStringify, oneLine, shortName,
  isReadTool, isWriteTool, isShellTool, mcpServerOf, filePathOf, readKeyOf, shellCommandOf, shellReadTarget,
} from '../session.mjs';
import { estimateTokens } from '../tokens.mjs';

/** True when a record looks like a Claude Code transcript line. */
export function looksLikeClaude(rec) {
  return (
    ((rec.type === 'user' || rec.type === 'assistant') && rec.message && typeof rec.message === 'object') ||
    rec.type === 'file-history-snapshot' ||
    (rec.type === 'summary' && typeof rec.leafUuid === 'string') ||
    (typeof rec.sessionId === 'string' && typeof rec.parentUuid !== 'undefined')
  );
}

const INJECTED_PREFIX = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|system-reminder|user-prompt-submit-hook|bash-input|bash-stdout|bash-stderr)\b|^\s*\[Request interrupted|^\s*Caveat: The messages below/;

/**
 * Claude Code writes one JSON record per line: user and assistant messages,
 * plus bookkeeping records (snapshots, titles, hook summaries...) that never
 * reach the model. Records we do not recognize are ignored, so new record
 * types added by future Claude Code versions do not break parsing.
 */
export function createClaudeParser(b, { isSubagent = false } = {}) {
  const tools = new Map(); // tool_use id -> { name, input, ... }
  const callsByMessageId = new Map();

  function onToolUse(block, ts) {
    const name = String(block.name || 'tool');
    const input = block.input ?? {};
    const server = mcpServerOf(name);
    let fileRef = filePathOf(input);
    let readKey = null;
    let read = false;
    let cmd = null;
    if (isReadTool(name) && fileRef) {
      read = true;
      readKey = readKeyOf(fileRef, input);
    } else if (isShellTool(name)) {
      cmd = shellCommandOf(input);
      const target = shellReadTarget(cmd);
      if (target) {
        read = true;
        fileRef = target;
        readKey = cmd;
      }
    }
    const writes = isWriteTool(name) ? fileRef : null;
    const label = fileRef && (read || writes) ? `${name} ${shortName(fileRef)}` : cmd ? `${name}: ${oneLine(cmd).slice(0, 60)}` : name;
    b.add('tool_call', label, safeStringify(input), {
      toolName: name, fileRef: writes || (read ? fileRef : null), writesFile: writes, mcpServer: server, timestamp: ts, keepEmpty: true,
      tokens: estimateTokens(safeStringify(input)) + 10,
    });
    if (block.id) tools.set(block.id, { name, fileRef, readKey, read, cmd, server });
  }

  function onToolResult(block, ts) {
    const { text, tokens } = flattenContent(block.content);
    const tool = tools.get(block.tool_use_id) || null;
    const name = tool?.name || 'tool';
    if (tool?.read && !block.is_error) {
      b.add('file_read', `Read ${shortName(tool.fileRef)}`, text, {
        tokens, toolName: name, fileRef: tool.fileRef, readKey: tool.readKey, timestamp: ts, keepEmpty: true,
      });
    } else {
      const what = tool?.cmd ? oneLine(tool.cmd).slice(0, 60) : tool?.fileRef ? shortName(tool.fileRef) : '';
      b.add('tool_output', `${name} output${what ? `: ${what}` : ''}${block.is_error ? ' (error)' : ''}`, text, {
        tokens, toolName: name, mcpServer: tool?.server, timestamp: ts, keepEmpty: true,
      });
    }
  }

  function onUser(rec, ts) {
    const content = rec.message?.content;
    if (rec.isCompactSummary) {
      b.add('injected', 'Compaction summary', flattenContent(content).text, { timestamp: ts });
      return;
    }
    if (typeof content === 'string') {
      if (rec.isMeta || INJECTED_PREFIX.test(content)) b.add('injected', injectedLabel(content), content, { timestamp: ts });
      else b.userPrompt(content, ts);
      return;
    }
    if (!Array.isArray(content)) return;
    const hasToolResult = content.some((c) => c?.type === 'tool_result');
    const promptParts = [];
    for (const block of content) {
      if (block?.type === 'tool_result') {
        onToolResult(block, ts);
      } else {
        const { text, tokens } = flattenContent(block);
        if (!tokens) continue;
        if (hasToolResult || rec.isMeta || INJECTED_PREFIX.test(text)) b.add('injected', injectedLabel(text), text, { tokens, timestamp: ts });
        else promptParts.push(block);
      }
    }
    if (promptParts.length) {
      const { text, tokens } = flattenContent(promptParts);
      b.turn++;
      b.notePrompt(text);
      b.add('user', `User prompt #${b.turn}`, text, { tokens, timestamp: ts, keepEmpty: true });
    }
  }

  function onAssistant(rec, ts) {
    const msg = rec.message;
    if (msg.model && msg.model !== '<synthetic>') b.model = msg.model;
    const usage = msg.usage;
    if (usage && msg.model !== '<synthetic>') {
      // Claude Code writes one record per content block, each repeating the
      // message's usage; count each API response once.
      const id = msg.id || rec.requestId || rec.uuid;
      const existing = id ? callsByMessageId.get(id) : null;
      if (existing) {
        existing.output = Math.max(existing.output, Number(usage.output_tokens) || 0);
      } else {
        const c = b.call({
          input: usage.input_tokens,
          cacheRead: usage.cache_read_input_tokens,
          cacheWrite: usage.cache_creation_input_tokens,
          cacheWrite1h: usage.cache_creation?.ephemeral_1h_input_tokens,
          output: usage.output_tokens,
          model: msg.model,
          timestamp: ts,
        });
        if (c && id) callsByMessageId.set(id, c);
      }
    }
    const content = msg.content;
    const blocks = Array.isArray(content) ? content : [content];
    for (const block of blocks) {
      if (block == null) continue;
      if (block.type === 'tool_use' || block.type === 'server_tool_use') {
        onToolUse(block, ts);
      } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        // Thinking text is often omitted from the log; count what is there.
        b.add('thinking', 'Thinking', block.thinking || '', { timestamp: ts });
      } else {
        const { text, tokens } = flattenContent(block);
        if (tokens) b.add('assistant', 'Assistant reply', text, { tokens, timestamp: ts });
      }
    }
  }

  function onShape(rec) {
    const shape = rec.shape;
    if (!shape || !Array.isArray(shape.tools)) return;
    const systemText = flattenContent(shape.system || []).text;
    b.toolSchemas = {
      systemTokens: estimateTokens(systemText),
      tools: shape.tools.map((t) => ({
        name: String(t?.name || 'tool'),
        server: mcpServerOf(t?.name),
        deferred: Boolean(t?.defer_loading),
        tokens: estimateTokens(safeStringify(t)),
      })),
    };
  }

  return function onRecord(rec) {
    const ts = typeof rec.timestamp === 'string' ? rec.timestamp : null;
    if (typeof rec.cwd === 'string' && !b.cwd) b.cwd = rec.cwd;
    switch (rec.type) {
      case 'user':
      case 'assistant':
        // Older Claude Code versions logged subagent turns inline; they ran in a separate context.
        if (rec.isSidechain && !isSubagent) return;
        b.stamp(ts);
        if (!rec.message || typeof rec.message !== 'object') return;
        if (rec.type === 'user') onUser(rec, ts);
        else onAssistant(rec, ts);
        return;
      case 'attachment': {
        // Context Claude Code attaches to a turn (memory files, hook output, reminders), as sent to the model.
        if (rec.isSidechain && !isSubagent) return;
        const rendered = Array.isArray(rec.rendered) ? flattenContent(rec.rendered.map((r) => r?.content ?? r)) : null;
        if (rendered?.tokens) b.add('injected', `Attachment: ${rec.attachment?.type || 'context'}`, rendered.text, { tokens: rendered.tokens, timestamp: ts });
        return;
      }
      case 'system':
        if (rec.subtype === 'compact_boundary') {
          const m = rec.compactMetadata || {};
          b.compaction({ trigger: m.trigger || null, preTokens: Number(m.preTokens) || null, postTokens: Number(m.postTokens) || null, timestamp: ts });
        }
        return;
      case 'summary':
        if (typeof rec.summary === 'string' && !b.title) b.title = rec.summary;
        return;
      case 'ai-title':
      case 'custom-title':
        if (typeof (rec.aiTitle ?? rec.customTitle ?? rec.title) === 'string') b.title = rec.aiTitle ?? rec.customTitle ?? rec.title;
        return;
      case 'api-request-shape':
        onShape(rec);
        return;
      case 'cost-state':
        // Claude Code's own running cost total, one series per process run (a resumed session starts a new run).
        if (Number.isFinite(rec.totalCostUSD)) b.loggedCostByRun.set(rec.startTime ?? 'run', rec.totalCostUSD);
        return;
      default:
    }
  };
}

function injectedLabel(text) {
  const m = String(text).match(/^\s*<([a-z-]+)/);
  if (m) return `Injected: <${m[1]}>`;
  if (/^\s*\[Request interrupted/.test(text)) return 'Interrupted by user';
  return 'Injected context';
}
