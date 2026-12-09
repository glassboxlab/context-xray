import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/context-xray.mjs', import.meta.url));

test('reports a busy port cleanly instead of crashing', async () => {
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const { port } = blocker.address();
  try {
    const r = spawnSync(process.execPath, [BIN, '--demo', '--no-open', '--port', String(port)], { encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /already in use/);
    assert.doesNotMatch(r.stderr, /Unhandled 'error' event/);
  } finally {
    blocker.close();
  }
});

test('--file rejects a directory', () => {
  const r = spawnSync(process.execPath, [BIN, '--file', fileURLToPath(new URL('.', import.meta.url)), '--cli'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /File not found/);
});
