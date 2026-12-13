import path from 'node:path';
import { estimateTokens, IMAGE_TOKENS } from './tokens.mjs';

const SNIPPET_CHARS = 180;

/**
 * Accumulates one transcript into the normalized session shape every format
 * parser produces and the analyzer consumes:
 *
 *   events      what entered the context window, in order, with estimated tokens
 *   calls       one entry per model API call, with the usage the log recorded
 *   compactions points where the agent summarized and dropped older context
 *   toolSchemas the system prompt and tool definitions, when the log records them
 */
export class SessionBuilder {
  constructor(source) {
    this.source = source;
    this.events = [];
    this.calls = [];
    this.compactions = [];
    this.toolSchemas = null;
    this.contextWindow = null;
    this.turn = 0;
    this.seq = 0;
    this.model = 'unknown';
    this.title = null;
    this.firstPrompt = null;
    this.cwd = null;
    this.startedAt = null;
    this.endedAt = null;
    this.loggedCostByRun = new Map();
  }

  nextSeq() {
    return this.seq++;
  }

  stamp(ts) {
    if (!ts || typeof ts !== 'string') return;
    if (!this.startedAt) this.startedAt = ts;
    this.endedAt = ts;
  }

  /** Adds a context item. `text` may be a string or any JSON value. */
  add(category, label, text, extra = {}) {
    const str = typeof text === 'string' ? text : text == null ? '' : safeStringify(text);
    const tokens = extra.tokens ?? estimateTokens(str);
    if (!tokens && !extra.keepEmpty) return null;
    const ev = {
      seq: this.nextSeq(),
      turn: this.turn,
      category,
      label,
      tokens,
      chars: extra.chars ?? str.length,
      snippet: oneLine(str).slice(0, SNIPPET_CHARS),
    };
    for (const k of ['toolName', 'fileRef', 'readKey', 'writesFile', 'mcpServer', 'timestamp', 'measured']) {
      if (extra[k] !== undefined && extra[k] !== null) ev[k] = extra[k];
    }
    this.events.push(ev);
    return ev;
  }

  /** Keeps the first real prompt as a fallback session name. */
  notePrompt(text) {
    if (this.firstPrompt) return;
    const t = promptTitle(text);
    if (t) this.firstPrompt = t;
  }

  userPrompt(text, ts) {
    this.turn++;
    this.notePrompt(text);
    return this.add('user', `User prompt #${this.turn}`, text, { timestamp: ts, keepEmpty: true });
  }

  /** Records one model API call. Token fields are the provider's own counts. */
  call({ input = 0, cacheRead = 0, cacheWrite = 0, cacheWrite1h = 0, output = 0, model = null, timestamp = null }) {
    const c = {
      seq: this.nextSeq(),
      turn: this.turn,
      input: num(input),
      cacheRead: num(cacheRead),
      cacheWrite: num(cacheWrite),
      // The part of cacheWrite written with the 1-hour cache lifetime (billed at a higher rate).
      cacheWrite1h: Math.min(num(cacheWrite1h), num(cacheWrite)),
      output: num(output),
      model: model || this.model,
    };
    c.context = c.input + c.cacheRead + c.cacheWrite;
    if (c.context === 0 && c.output === 0) return null; // placeholder record, no real call
    if (timestamp) c.timestamp = timestamp;
    this.calls.push(c);
    return c;
  }

  compaction(info = {}) {
    this.compactions.push({ seq: this.nextSeq(), turn: this.turn, ...info });
  }

  finish(meta) {
    return {
      ...meta,
      source: this.source,
      model: this.model,
      title: this.title,
      firstPrompt: this.firstPrompt,
      project: this.cwd ? path.basename(this.cwd) : null,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      contextWindow: this.contextWindow,
      loggedCostUsd: this.loggedCostByRun.size ? [...this.loggedCostByRun.values()].reduce((a, v) => a + v, 0) : null,
      events: this.events,
      calls: this.calls,
      compactions: this.compactions,
      toolSchemas: this.toolSchemas,
    };
  }
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function safeStringify(v) {
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
}

/** A short, readable title from prompt text: `/cmd args` for slash commands, markup tags removed. */
export function promptTitle(text) {
  const str = String(text || '');
  const cmd = str.match(/<command-name>([^<]*)<\/command-name>/);
  if (cmd) {
    const args = str.match(/<command-args>([^<]*)<\/command-args>/);
    return oneLine(`${cmd[1]} ${args ? args[1] : ''}`).slice(0, 80);
  }
  return oneLine(str.replace(/<\/?[A-Za-z_][\w:-]*(?:\s[^<>]*)?>/g, ' ')).slice(0, 80);
}

export function oneLine(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

/**
 * Flattens a message `content` value (string, or array of typed blocks) into
 * text plus a separate count of image/document blocks, whose base64 payload
 * must not be counted as text.
 */
export function flattenContent(content) {
  let text = '';
  let media = 0;
  const visit = (part) => {
    if (part == null) return;
    if (typeof part === 'string') {
      text += (text ? '\n' : '') + part;
      return;
    }
    if (Array.isArray(part)) {
      for (const p of part) visit(p);
      return;
    }
    if (typeof part !== 'object') {
      text += String(part);
      return;
    }
    const t = part.type;
    if (t === 'image' || t === 'input_image' || t === 'document' || t === 'image_url') {
      media++;
      return;
    }
    if (typeof part.text === 'string') return visit(part.text);
    if (typeof part.thinking === 'string') return visit(part.thinking);
    if (part.content !== undefined) return visit(part.content);
    if (typeof part.output === 'string') return visit(part.output);
    if (part.input !== undefined) return visit(safeStringify(part.input));
    if (t === 'tool_reference' && part.tool_name) return visit(String(part.tool_name));
    visit(safeStringify(part));
  };
  visit(content);
  return { text, media, tokens: estimateTokens(text) + media * IMAGE_TOKENS };
}

// ---------------------------------------------------------------------------
// Tool classification shared by all formats

const READ_TOOL = /^(read|read_file|view_file|view|open_file|notebookread|read_text_file|read_multiple_files|get_file_contents)$/i;
const WRITE_TOOL = /^(write|edit|multiedit|notebookedit|write_file|edit_file|write_to_file|replace_file_content|apply_patch|str_replace_editor|str_replace|create_file)$/i;
const SHELL_TOOL = /^(bash|shell|run_command|exec_command|local_shell|powershell|terminal|run_terminal_cmd)$/i;

/** The tool's own name without an `mcp__server__` prefix. */
export function baseToolName(name) {
  const s = String(name || '');
  if (s.startsWith('mcp__')) return s.split('__').slice(2).join('__') || s;
  return s;
}

export function mcpServerOf(name) {
  const s = String(name || '');
  if (!s.startsWith('mcp__')) return null;
  return s.split('__')[1] || null;
}

export const isReadTool = (name) => READ_TOOL.test(baseToolName(name));
export const isWriteTool = (name) => WRITE_TOOL.test(baseToolName(name));
export const isShellTool = (name) => SHELL_TOOL.test(baseToolName(name));

export function filePathOf(input) {
  if (!input || typeof input !== 'object') return null;
  const c =
    input.file_path ?? input.path ?? input.Path ?? input.AbsolutePath ?? input.TargetFile ??
    input.notebook_path ?? input.filepath ?? input.filename ?? input.target_file;
  return typeof c === 'string' && c.length > 0 && c.length < 400 ? c : null;
}

/** A key that is equal for two reads of the same file and the same lines. */
export function readKeyOf(filePathValue, input) {
  if (!filePathValue) return null;
  const i = input || {};
  const from = i.offset ?? i.StartLine ?? i.start_line ?? i.view_range?.[0] ?? '';
  const to = i.limit ?? i.EndLine ?? i.end_line ?? i.view_range?.[1] ?? '';
  return from === '' && to === '' ? filePathValue : `${filePathValue}#${from}:${to}`;
}

export function shellCommandOf(input) {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object') return null;
  const c = input.command ?? input.cmd ?? input.CommandLine ?? input.commandLine;
  if (Array.isArray(c)) {
    // Codex runs ["bash", "-lc", "<script>"]
    const last = c[c.length - 1];
    return typeof last === 'string' ? last : c.join(' ');
  }
  return typeof c === 'string' ? c : null;
}

/**
 * Recognizes shell commands whose only purpose is to print one file
 * (`cat f`, `sed -n '1,200p' f`, `nl -ba f | head`), which is how Codex and
 * other shell-first agents read files.
 */
export function shellReadTarget(command) {
  if (!command) return null;
  const cmd = String(command).trim();
  if (cmd.length > 300 || /[;&]|\n/.test(cmd)) return null;
  const m = cmd.match(
    /^(?:cat|less|more|nl(?:\s+-\w+)*|head(?:\s+-n?\s*\d+)?|tail(?:\s+-n?\s*\d+)?|sed\s+-n\s+(?:'[^']*'|"[^"]*"|\S+))\s+("[^"]+"|'[^']+'|[^\s|<>]+)\s*(?:\|\s*(?:head|tail|nl|sed)[^|]*)?$/
  );
  if (!m) return null;
  return m[1].replace(/^["']|["']$/g, '');
}

export function shortName(p) {
  return path.basename(String(p || '')) || String(p || '');
}
