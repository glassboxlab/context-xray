import { flattenContent, safeStringify, shortName, filePathOf, isReadTool } from '../session.mjs';
import { estimateTokens } from '../tokens.mjs';

/**
 * Fallback for chat-style JSONL ({ role, content } per line, optionally
 * nested under `message`), as written by many agent frameworks.
 */
export function createGenericParser(b) {
  let lastTool = null;
  return function onRecord(rec) {
    const ts = rec.timestamp || rec.created_at || rec.time || null;
    const msg = rec.message && typeof rec.message === 'object' ? rec.message : rec;
    const role = msg.role || rec.type;
    if (typeof msg.model === 'string') b.model = msg.model;
    const usage = msg.usage || rec.usage;
    if (usage && typeof usage === 'object') {
      b.call({
        input: usage.input_tokens ?? usage.prompt_tokens,
        cacheRead: usage.cache_read_input_tokens ?? usage.cached_tokens ?? usage.prompt_tokens_details?.cached_tokens,
        cacheWrite: usage.cache_creation_input_tokens,
        output: usage.output_tokens ?? usage.completion_tokens,
        timestamp: ts,
      });
    }
    const content = msg.content ?? rec.text ?? rec.output;
    const { text, tokens } = flattenContent(content);
    if (role === 'system' || role === 'developer') {
      b.add('system_mcp', 'System prompt', text, { tokens, timestamp: ts });
    } else if (role === 'user' || role === 'human') {
      b.userPrompt(text, ts);
    } else if (role === 'assistant' || role === 'model' || role === 'ai') {
      if (tokens) b.add('assistant', 'Assistant reply', text, { tokens, timestamp: ts });
      const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      for (const tc of calls) {
        const name = tc?.function?.name || tc?.name || 'tool';
        let args = tc?.function?.arguments ?? tc?.arguments ?? tc?.input ?? {};
        if (typeof args === 'string') {
          try {
            args = JSON.parse(args);
          } catch {
            // keep string
          }
        }
        const json = typeof args === 'string' ? args : safeStringify(args);
        const fileRef = filePathOf(args);
        b.add('tool_call', fileRef ? `${name} ${shortName(fileRef)}` : name, json, { tokens: estimateTokens(json) + 10, toolName: name, timestamp: ts, keepEmpty: true });
        lastTool = { name, fileRef: isReadTool(name) ? fileRef : null };
      }
    } else if (role === 'tool' || role === 'function' || rec.type === 'tool_output' || rec.type === 'function_call_output') {
      const name = rec.name || msg.name || lastTool?.name || 'tool';
      const fileRef = filePathOf(rec) || lastTool?.fileRef || null;
      if (fileRef) b.add('file_read', `Read ${shortName(fileRef)}`, text, { tokens, toolName: name, fileRef, readKey: fileRef, timestamp: ts, keepEmpty: true });
      else b.add('tool_output', `${name} output`, text, { tokens, toolName: name, timestamp: ts, keepEmpty: true });
      lastTool = null;
    }
  };
}
