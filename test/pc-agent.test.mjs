import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { main } from '../agent/cli.mjs';
import { server } from '../src/server.mjs';
import { parseMarkdown, readVault, writeRecord, watchVault } from '../agent/vault.mjs';
import { sync } from '../agent/sync.mjs';

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pc-agent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('ciphertext roundtrip, exclusive writes and fail-closed parsing', async t => {
  const vault = await temporary(t);
  const record = { id: 'abc', profile: 'sealed', ciphertext: 'abcd==', sensitivity: 'restricted' };
  await writeRecord(vault, record);
  const [note] = await readVault(vault);
  assert.equal(note.record.ciphertext, record.ciphertext);
  assert.equal(note.record.content, null);
  assert.equal(note.record.sensitivity, 'restricted');
  await assert.rejects(writeRecord(vault, record), { code: 'EEXIST' });
  await assert.rejects(writeRecord(vault, { ...record, id: '../bad' }), /Invalid/);
  assert.throws(() => parseMarkdown('---\nprofile: share\n---\nsecret'), /ciphertext/);
  assert.equal(parseMarkdown('ordinary note'), null);
});

test('watch nested Markdown changes', { timeout: 5000 }, async t => {
  const vault = await temporary(t);
  await mkdir(join(vault, 'notes'));
  const file = join('notes', 'new.md');
  const changed = Promise.withResolvers();
  const watcher = watchVault(vault, (_, name) => changed.resolve(name));
  t.after(() => watcher.close());
  await writeFile(join(vault, file), 'hello');
  assert.equal(await changed.promise, file);
});

test('CLI pushes and pulls against Provider, preserves metadata and detects conflicts', async t => {
  const vault = await temporary(t);
  // Exercise the real Node HTTP request handler without binding a TCP port.
  const url = 'http://provider.test';
  t.mock.method(globalThis, 'fetch', (target, init) => new Promise((resolve, reject) => {
    assert.equal(new URL(target).origin, url);
    assert.equal(init.headers.authorization, 'Bearer alice');
    const req = Object.assign(Readable.from(init.body ? [Buffer.from(init.body)] : []), {
      url: new URL(target).pathname, method: init.method, headers: init.headers,
    });
    const res = {
      writeHead(status) { this.status = status; },
      end(body) { resolve(new Response(body, { status: this.status })); },
    };
    server.listeners('request')[0](req, res).catch(reject);
  }));
  const options = { vault, server: url, token: 'alice' };
  const post = async (path, data) => (await fetch(url + path, {
    method: 'POST', headers: { authorization: 'Bearer alice' }, body: JSON.stringify(data),
  })).json();
  const file = join(vault, 'note.md');
  await writeFile(file, '---\r\ntags: [test]\r\nprofile: "assist"\r\nsensitivity: public\r\n---\r\n한글\r\n');
  await assert.rejects(sync(options), /active Assist grant/);
  await post('/grants', { kind: 'assist', grantee: 'helper' });
  const remote = await post('/records', { profile: 'share', ciphertext: 'abc',
    provenance: { source: 'test' } });
  const result = await main(['sync',
    '--vault', vault, '--server', url, '--token', 'alice']);
  assert.deepEqual(result, { pushed: 1, pulled: 1, skipped: 0 });
  const text = await readFile(file, 'utf8');
  assert.ok(text.includes('tags: [test]\r\n'));
  assert.ok(parseMarkdown(text).id);
  assert.equal(parseMarkdown(text).content, '한글\r\n');
  assert.equal(parseMarkdown(await readFile(join(vault, remote.id + '.md'), 'utf8')).ciphertext, 'abc');
  assert.deepEqual(await sync(options), { pushed: 0, pulled: 0, skipped: 2 });
  await writeFile(file, text + 'edit');
  await assert.rejects(sync(options), /Conflicting/);
});
