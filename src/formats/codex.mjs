import {
  flattenContent, safeStringify, oneLine, shortName,
  isReadTool, isWriteTool, isShellTool, mcpServerOf, filePathOf, readKeyOf, shellCommandOf, shellReadTarget,
} from '../session.mjs';
import { estimateTokens } from '../tokens.mjs';

const CODEX_TYPES = new Set(['session_meta', 'response_item', 'event_msg', 'turn_context', 'compacted', 'world_state']);

export function looksLikeCodex(rec) {
  return CODEX_TYPES.has(rec.type) && rec.payload !== undefined;
}

// Codex sends AGENTS.md and the environment description as user/developer
// messages; they are context the harness injects, not prompts the user typed.
const INJECTED_USER = /^\s*(<environment_context>|<user_instructions>|<permissions instructions>|<user_shell_command>|# AGENTS\.md instructions|<INSTRUCTIONS>)/;

function parseArgs(args) {
  if (args && typeof args === 'object') return args;
  if (typeof args !== 'string') return {};
  try {
    const v = JSON.parse(args);
    return v && typeof v === 'object' ? v : { input: args };
  } catch {
    return { input: args };
  }
}

/**
 * Codex CLI rollout files: each line is { timestamp, type, payload }.
 * `response_item` lines are what the model saw and said; `event_msg` lines are
 * UI events, of which only `token_count` (real API usage) is used here.
 */
export function createCodexParser(b) {
  const calls = new Map(); // call_id -> tool info
  let lastTotal = -1;

  function onToolCall(p, ts) {
    const name = String(p.name || (p.type === 'local_shell_call' ? 'shell' : p.type === 'web_search_call' ? 'web_search' : 'tool'));
    const input = p.type === 'local_shell_call' ? p.action || {} : p.type === 'custom_tool_call' ? { input: p.input } : parseArgs(p.arguments);
    const server = mcpServerOf(name) || (p.namespace ? String(p.namespace) : null);
    let fileRef = filePathOf(input);
    let read = false;
    let readKey = null;
    let cmd = null;
    if (isReadTool(name) && fileRef) {
      read = true;
      readKey = readKeyOf(fileRef, input);
    } else if (isShellTool(name) || p.type === 'local_shell_call') {
      cmd = shellCommandOf(input);
      const target = shellReadTarget(cmd);
      if (target) {
        read = true;
        fileRef = target;
        readKey = cmd;
      }
    }
    const writes = isWriteTool(name) ? fileRef : null;
    const raw = typeof p.arguments === 'string' ? p.arguments : typeof p.input === 'string' ? p.input : safeStringify(input);
    const label = cmd ? `${name}: ${oneLine(cmd).slice(0, 60)}` : fileRef ? `${name} ${shortName(fileRef)}` : name;
    b.add('tool_call', label, raw, {
      tokens: estimateTokens(raw) + 10, toolName: name, fileRef: writes || (read ? fileRef : null), writesFile: writes,
      mcpServer: server, timestamp: ts, keepEmpty: true,
    });
    if (p.call_id) calls.set(p.call_id, { name, fileRef, read, readKey, cmd, server });
  }

  function onToolOutput(p, ts) {
    let out = p.output;
    // function_call_output.output is sometimes a JSON string {"output": "...", "metadata": {...}}
    if (typeof out === 'string' && out.startsWith('{"output"')) {
      try {
        out = JSON.parse(out).output ?? out;
      } catch {
        // keep raw
      }
    }
    const { text, tokens } = flattenContent(out);
    const tool = calls.get(p.call_id) || null;
    const name = tool?.name || 'tool';
    if (tool?.read) {
      b.add('file_read', `Read ${shortName(tool.fileRef)}`, text, { tokens, toolName: name, fileRef: tool.fileRef, readKey: tool.readKey, timestamp: ts, keepEmpty: true });
    } else {
      const what = tool?.cmd ? `: ${oneLine(tool.cmd).slice(0, 60)}` : '';
      b.add('tool_output', `${name} output${what}`, text, { tokens, toolName: name, mcpServer: tool?.server, timestamp: ts, keepEmpty: true });
    }
  }

  function onMessage(p, ts) {
    const { text, tokens } = flattenContent(p.content);
    if (!tokens) return;
    if (p.role === 'assistant') b.add('assistant', 'Assistant reply', text, { tokens, timestamp: ts });
    else if (p.role === 'user' && !INJECTED_USER.test(text)) {
      b.turn++;
      b.notePrompt(text);
      b.add('user', `User prompt #${b.turn}`, text, { tokens, timestamp: ts, keepEmpty: true });
    } else {
      const m = text.match(/^\s*<([a-z_ ]+)>/i);
      const label = /^\s*# AGENTS\.md/.test(text) ? 'AGENTS.md instructions' : m ? `Injected: <${m[1]}>` : p.role === 'developer' ? 'Developer instructions' : 'Injected context';
      b.add('injected', label, text, { tokens, timestamp: ts });
    }
  }

  return function onRecord(rec) {
    const ts = typeof rec.timestamp === 'string' ? rec.timestamp : null;
    const p = rec.payload && typeof rec.payload === 'object' ? rec.payload : {};
    b.stamp(ts);
    switch (rec.type) {
      case 'session_meta': {
        if (typeof p.cwd === 'string') b.cwd = p.cwd;
        const instr = p.base_instructions?.text ?? p.instructions;
        if (typeof instr === 'string' && instr) b.add('system_mcp', 'Base instructions (system prompt)', instr, { timestamp: ts });
        return;
      }
      case 'turn_context':
        if (typeof p.model === 'string') b.model = p.model;
        if (typeof p.cwd === 'string' && !b.cwd) b.cwd = p.cwd;
        return;
      case 'compacted':
        b.compaction({ trigger: null, timestamp: ts });
        if (typeof p.message === 'string' && p.message) b.add('injected', 'Compaction summary', p.message, { timestamp: ts });
        return;
      case 'event_msg':
        if (p.type === 'token_count' && p.info) {
          const last = p.info.last_token_usage;
          const total = Number(p.info.total_token_usage?.total_tokens);
          if (Number.isFinite(Number(p.info.model_context_window))) b.contextWindow = Number(p.info.model_context_window);
          // Codex repeats the same token_count event; a call happened only when the running total moved.
          if (last && total !== lastTotal) {
            lastTotal = total;
            const input = Number(last.input_tokens) || 0;
            const cached = Math.min(input, Number(last.cached_input_tokens) || 0);
            b.call({ input: input - cached, cacheRead: cached, output: Number(last.output_tokens) || 0, timestamp: ts });
          }
        } else if (p.type === 'thread_settings_applied' && typeof p.thread_settings?.model === 'string') {
          b.model = p.thread_settings.model;
        } else if (p.type === 'context_compacted') {
          b.compaction({ trigger: null, timestamp: ts });
        }
        return;
      case 'response_item':
        switch (p.type) {
          case 'message':
            onMessage(p, ts);
            return;
          case 'reasoning': {
            const { text } = flattenContent(p.summary);
            b.add('thinking', 'Reasoning summary', text, { timestamp: ts });
            return;
          }
          case 'function_call':
          case 'custom_tool_call':
          case 'local_shell_call':
          case 'web_search_call':
            onToolCall(p, ts);
            return;
          case 'function_call_output':
          case 'custom_tool_call_output':
          case 'local_shell_call_output':
            onToolOutput(p, ts);
            return;
          case 'additional_tools': {
            const list = Array.isArray(p.tools) ? p.tools : [];
            const byServer = new Map();
            for (const t of list) {
              const key = mcpServerOf(t?.name) || (t?.namespace ? String(t.namespace) : null) || '';
              const e = byServer.get(key) || { n: 0, json: '' };
              e.n++;
              e.json += safeStringify(t);
              byServer.set(key, e);
            }
            for (const [server, e] of byServer) {
              b.add('system_mcp', server ? `MCP server: ${server} (${e.n} tools)` : `Tool schemas (${e.n} tools)`, e.json, {
                mcpServer: server || undefined, timestamp: ts,
              });
            }
            return;
          }
          default:
        }
        return;
      default:
    }
  };
}
