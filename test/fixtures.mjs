// Synthetic transcripts in the formats context-xray reads. Every value here is
// made up; the record shapes follow what each agent writes to disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tmpDir(prefix = 'cxr-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function writeJsonl(file, records, { truncatedTail = null } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let body = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  if (truncatedTail) body += truncatedTail; // a last line cut off mid-write
  fs.writeFileSync(file, body);
  return file;
}

export const text = (n, word = 'line of source code ') => word.repeat(Math.ceil(n / word.length)).slice(0, n);

const usage = (o) => ({
  input_tokens: o.input ?? 5,
  cache_creation_input_tokens: o.write ?? 0,
  cache_read_input_tokens: o.read ?? 0,
  output_tokens: o.output ?? 50,
  cache_creation: { ephemeral_5m_input_tokens: (o.write ?? 0) - (o.write1h ?? 0), ephemeral_1h_input_tokens: o.write1h ?? 0 },
});

const base = { sessionId: 's-1', cwd: '/home/dev/webapp', version: '2.0.0', userType: 'external', isSidechain: false, parentUuid: null };

function assistant(id, blocks, u) {
  // Claude Code writes one record per content block, each repeating the message usage.
  return blocks.map((b, i) => ({
    ...base, type: 'assistant', uuid: `${id}-${i}`, timestamp: '2026-12-01T10:00:00.000Z',
    message: { id, type: 'message', role: 'assistant', model: 'claude-sonnet-4-6', content: [b], usage: u, stop_reason: null },
  }));
}
const toolResult = (id, content) => ({
  ...base, type: 'user', uuid: `r-${id}`, timestamp: '2026-12-01T10:00:01.000Z',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
});
const readUse = (id, file) => ({ type: 'tool_use', id, name: 'Read', input: { file_path: file } });

export const CLAUDE_USAGE = [
  // per API call: input, cache write (of which 1h), cache read, output
  { input: 5, write: 20000, write1h: 0, read: 0, output: 50 },
  { input: 5, write: 2200, write1h: 1000, read: 20000, output: 50 },
  { input: 5, write: 12000, write1h: 0, read: 22200, output: 50 },
  { input: 5, write: 300, write1h: 0, read: 34200, output: 50 },
  { input: 5, write: 100, write1h: 0, read: 34500, output: 50 },
  { input: 5, write: 100, write1h: 0, read: 36600, output: 50 },
  { input: 5, write: 5000, write1h: 0, read: 20000, output: 30 },
];

/**
 * A Claude Code session with: multi-record messages (usage repeated), a
 * schema record with two MCP servers (one used) and a deferred one, a
 * redundant re-read, a lockfile read, a noisy Bash output, an edit followed by
 * a legitimate re-read, a compaction, an image, a sidechain record, an
 * unknown record type, two cost-state runs and a truncated last line.
 */
export function claudeSession(dir) {
  const appJs = text(8000); // ~2,000 tokens
  const u = CLAUDE_USAGE.map(usage);
  const records = [
    { type: 'file-history-snapshot', messageId: 'm0', snapshot: {}, isSnapshotUpdate: false },
    { type: 'api-request-shape', sessionId: 's-1', shape: {
      system: [{ type: 'text', text: text(4000, 'You are a coding agent. ') }],
      tools: [
        { name: 'Read', description: text(2000), input_schema: {} },
        { name: 'Bash', description: text(2000), input_schema: {} },
        { name: 'mcp__github__create_issue', description: text(4000), input_schema: {} },
        { name: 'mcp__playwright__navigate', description: text(20000), input_schema: {} },
        { name: 'mcp__playwright__click', description: text(20000), input_schema: {} },
        { name: 'mcp__slack__post', description: text(9000), input_schema: {}, defer_loading: true },
      ],
    } },
    { ...base, type: 'user', uuid: 'u1', timestamp: '2026-12-01T09:59:00.000Z', message: { role: 'user', content: 'Fix the failing login test' } },
    { ...base, type: 'user', uuid: 'u1m', isMeta: true, message: { role: 'user', content: '<system-reminder>Project memory: keep functions small.</system-reminder>' } },
    ...assistant('msg_1', [{ type: 'text', text: 'Let me look at the app.' }, readUse('t1', 'src/app.js')], u[0]),
    toolResult('t1', appJs),
    ...assistant('msg_2', [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test' } }], u[1]),
    toolResult('t2', text(48000, 'FAIL at test/login.test.js:42 expected 200 ')),
    ...assistant('msg_3', [readUse('t3', 'src/app.js'), readUse('t4', 'package-lock.json')], u[2]),
    toolResult('t3', appJs),
    toolResult('t4', text(20000, '"node_modules/x": {"version": "1.0.0"} ')),
    ...assistant('msg_4', [{ type: 'tool_use', id: 't5', name: 'Edit', input: { file_path: 'src/app.js', old_string: 'a', new_string: 'b' } }], u[3]),
    toolResult('t5', 'The file src/app.js has been updated.'),
    ...assistant('msg_5', [readUse('t6', 'src/app.js')], u[4]),
    toolResult('t6', appJs),
    ...assistant('msg_6', [{ type: 'tool_use', id: 't7', name: 'mcp__github__create_issue', input: { title: 'Login flake' } }], u[5]),
    toolResult('t7', 'Created issue #7'),
    { ...base, type: 'user', uuid: 'side', isSidechain: true, message: { role: 'user', content: text(40000, 'subagent prompt ') } },
    { type: 'future-record-type', payload: { anything: true } },
    { ...base, type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: 36800, postTokens: 3000 } },
    { ...base, type: 'user', uuid: 'cs', isCompactSummary: true, message: { role: 'user', content: 'Summary: fixed login test, edited src/app.js.' } },
    { ...base, type: 'user', uuid: 'u2', message: { role: 'user', content: [{ type: 'text', text: 'Here is a screenshot of the error' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(400000) } }] } },
    ...assistant('msg_7', [{ type: 'text', text: 'Thanks, that confirms the fix.' }], u[6]),
    { type: 'ai-title', sessionId: 's-1', aiTitle: 'Fix flaky login test' },
    { type: 'cost-state', sessionId: 's-1', startTime: 1, totalCostUSD: 0.4 },
    { type: 'cost-state', sessionId: 's-1', startTime: 1, totalCostUSD: 0.5 },
    { type: 'cost-state', sessionId: 's-1', startTime: 2, totalCostUSD: 0.25 },
  ];
  return writeJsonl(path.join(dir, 'claude-session.jsonl'), records, { truncatedTail: '{"type":"assistant","message":{"id":"msg_8","con' });
}

/** A Codex CLI rollout: shell reads, repeated token_count events, AGENTS.md injection, MCP tools. */
export function codexSession(dir) {
  const ts = '2026-12-02T08:00:00.000Z';
  const r = (type, payload) => ({ timestamp: ts, type, payload });
  const tc = (total, input, cached) => r('event_msg', { type: 'token_count', info: { total_token_usage: { total_tokens: total }, last_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: 100 }, model_context_window: 272000 } });
  const sed = JSON.stringify({ command: ['bash', '-lc', "sed -n '1,400p' src/orders.py"] });
  const records = [
    r('session_meta', { id: 'c-1', cwd: '/home/dev/api', base_instructions: { text: text(6000, 'You are Codex. ') } }),
    r('turn_context', { cwd: '/home/dev/api', model: 'gpt-5.2-codex' }),
    r('response_item', { type: 'additional_tools', role: 'developer', tools: [
      { name: 'mcp__linear__list_issues', description: text(6000) },
      { name: 'mcp__linear__create_issue', description: text(6000) },
    ] }),
    r('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for /home/dev/api\n' + text(2000) }] }),
    r('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Why is the /orders endpoint slow?' }] }),
    r('event_msg', { type: 'user_message', message: 'Why is the /orders endpoint slow?' }),
    r('response_item', { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Look at the handler first.' }], encrypted_content: 'xxx' }),
    r('response_item', { type: 'function_call', name: 'shell', arguments: sed, call_id: 'c1' }),
    tc(9100, 9000, 0),
    tc(9100, 9000, 0), // Codex repeats token_count events; this is the same call
    r('response_item', { type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: text(12000, 'def handler(): pass '), metadata: { exit_code: 0 } }) }),
    r('response_item', { type: 'function_call', name: 'shell', arguments: sed, call_id: 'c2' }),
    tc(21300, 12100, 9000),
    r('response_item', { type: 'function_call_output', call_id: 'c2', output: text(12000, 'def handler(): pass ') }),
    r('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'The handler loads every order row; add pagination.' }] }),
    tc(36500, 15100, 12000),
  ];
  return writeJsonl(path.join(dir, 'rollout-2026-12-02T08-00-00-c-1.jsonl'), records);
}

/** An Antigravity transcript: planner responses with tool calls, positional tool results, a checkpoint. */
export function antigravitySession(dir) {
  const t = '2026-12-03T10:00:00Z';
  const records = [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: t, content: 'Add a dark mode toggle' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: t, input_tokens: 7000, cache_read_tokens: 0, output_tokens: 80,
      tool_calls: [{ name: 'read_file', args: { Path: '/home/dev/site/style.css' } }, { name: 'run_command', args: { CommandLine: 'npm run build', Cwd: '/home/dev/site' } }] },
    { step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: t, content: 'Created At: 2026-12-03T10:00:01Z\nCompleted At: 2026-12-03T10:00:01Z\n' + text(6000, 'body { color: black } ') },
    { step_index: 3, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: t, content: 'Created At: 2026-12-03T10:00:02Z\nCompleted At: 2026-12-03T10:00:09Z\nCommand exited with 0\n' + text(2000, 'built in 2s ') },
    { step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: t, input_tokens: 2500, cache_read_tokens: 7000, output_tokens: 120,
      tool_calls: [{ name: 'read_file', args: { Path: '/home/dev/site/style.css' } }] },
    { step_index: 5, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: t, content: text(6000, 'body { color: black } ') },
    { step_index: 6, source: 'SYSTEM', type: 'CHECKPOINT', status: 'DONE', created_at: t, content: 'Checkpoint: read style.css, build passes.', input_tokens: 0, output_tokens: 0 },
    { step_index: 7, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: t, content: 'Added the toggle.', input_tokens: 900, cache_read_tokens: 3000, output_tokens: 40 },
  ];
  return writeJsonl(path.join(dir, 'brain', 'conv-1', '.system_generated', 'logs', 'transcript_full.jsonl'), records);
}

/** A plain chat-style JSONL as written by many agent frameworks. */
export function genericSession(dir) {
  return writeJsonl(path.join(dir, 'chat.jsonl'), [
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: 'Summarize README.md' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'x', function: { name: 'read_file', arguments: '{"path":"README.md"}' } }] },
    { role: 'tool', name: 'read_file', content: text(4000, '# Title ') },
    { role: 'assistant', content: 'It is a README.', usage: { prompt_tokens: 1200, completion_tokens: 10 } },
  ]);
}
