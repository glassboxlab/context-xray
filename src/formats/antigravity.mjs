import {
  safeStringify, oneLine, shortName,
  isReadTool, isWriteTool, isShellTool, mcpServerOf, filePathOf, readKeyOf, shellCommandOf, shellReadTarget,
} from '../session.mjs';
import { estimateTokens } from '../tokens.mjs';

const AG_TYPES = new Set(['USER_INPUT', 'PLANNER_RESPONSE', 'GENERIC', 'SYSTEM_MESSAGE', 'CHECKPOINT']);

export function looksLikeAntigravity(rec) {
  return AG_TYPES.has(rec.type) && ('step_index' in rec || 'source' in rec);
}

/**
 * Antigravity transcripts: USER_INPUT, PLANNER_RESPONSE (model output with
 * token counts and tool calls), GENERIC (tool results, in call order),
 * SYSTEM_MESSAGE and CHECKPOINT (a compaction summary).
 */
export function createAntigravityParser(b) {
  const pending = [];

  return function onRecord(rec) {
    const ts = typeof rec.created_at === 'string' ? rec.created_at : null;
    b.stamp(ts);
    const content = typeof rec.content === 'string' ? rec.content : '';
    switch (rec.type) {
      case 'USER_INPUT':
        b.userPrompt(content, ts);
        return;
      case 'SYSTEM_MESSAGE':
        b.add('injected', 'System message', content, { timestamp: ts });
        return;
      case 'CHECKPOINT':
        b.compaction({ trigger: 'checkpoint', timestamp: ts });
        b.add('injected', 'Checkpoint summary', content, { timestamp: ts });
        return;
      case 'PLANNER_RESPONSE': {
        if (rec.input_tokens !== undefined || rec.output_tokens !== undefined) {
          b.call({ input: rec.input_tokens, cacheRead: rec.cache_read_tokens, output: rec.output_tokens, timestamp: ts });
        }
        if (typeof rec.model === 'string') b.model = rec.model;
        if (content) b.add('assistant', 'Assistant reply', content, { timestamp: ts });
        for (const tc of Array.isArray(rec.tool_calls) ? rec.tool_calls : []) {
          const name = String(tc?.name || 'tool');
          const args = tc?.args && typeof tc.args === 'object' ? tc.args : {};
          let fileRef = filePathOf(args);
          let read = isReadTool(name) && Boolean(fileRef);
          let readKey = read ? readKeyOf(fileRef, args) : null;
          let cmd = null;
          if (!read && isShellTool(name)) {
            cmd = shellCommandOf(args);
            const target = shellReadTarget(cmd);
            if (target) {
              read = true;
              fileRef = target;
              readKey = cmd;
            }
          }
          const writes = isWriteTool(name) ? fileRef : null;
          const json = safeStringify(args);
          b.add('tool_call', cmd ? `${name}: ${oneLine(cmd).slice(0, 60)}` : fileRef ? `${name} ${shortName(fileRef)}` : name, json, {
            tokens: estimateTokens(json) + 10, toolName: name, fileRef: writes || (read ? fileRef : null), writesFile: writes,
            mcpServer: mcpServerOf(name), timestamp: ts, keepEmpty: true,
          });
          pending.push({ name, fileRef, read, readKey, cmd });
        }
        return;
      }
      case 'GENERIC': {
        const text = content.replace(/^(Created At|Completed At):[^\n]*\n/gm, '');
        const tool = pending.shift() || null;
        if (tool?.read) {
          b.add('file_read', `Read ${shortName(tool.fileRef)}`, text, { toolName: tool.name, fileRef: tool.fileRef, readKey: tool.readKey, timestamp: ts, keepEmpty: true });
        } else {
          const what = tool?.cmd ? `: ${oneLine(tool.cmd).slice(0, 60)}` : '';
          b.add('tool_output', `${tool?.name || 'tool'} output${what}`, text, { toolName: tool?.name, timestamp: ts, keepEmpty: true });
        }
        return;
      }
      default:
    }
  };
}
