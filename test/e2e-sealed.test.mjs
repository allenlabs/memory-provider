// E2E demo of the AMS-Sealed profile: the client encrypts with WebCrypto
// AES-256-GCM and the provider only ever stores ciphertext. The key never
// leaves the client, so the stored record contains no plaintext.
import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { Provider } from "../src/store.mjs";
import { server } from "../src/server.mjs";

const { subtle } = webcrypto;
const PLAINTEXT = "Meet me at the old lighthouse at midnight. Bring the ledger.";

// Client-side sealed envelope: base64url(iv | ciphertext | tag), fresh
// 96-bit IV per record, non-exportable AES-256 key.
async function newKey() {
  return subtle.generateKey({ name: "AES-GCM", length: 256 }, false,
    ["encrypt", "decrypt"]);
}

async function seal(key, plaintext) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key,
    new TextEncoder().encode(plaintext));
  const envelope = new Uint8Array(12 + ct.byteLength);
  envelope.set(iv);
  envelope.set(new Uint8Array(ct), 12);
  return Buffer.from(envelope).toString("base64url");
}

async function open(key, envelope) {
  const raw = Buffer.from(envelope, "base64url");
  const pt = await subtle.decrypt(
    { name: "AES-GCM", iv: raw.subarray(0, 12) }, key, raw.subarray(12));
  return new TextDecoder().decode(pt);
}

test("e2e sealed (direct): AES-256-GCM round trip through Provider", async () => {
  const provider = await new Provider().init();
  const key = await newKey();

  const ciphertext = await seal(key, PLAINTEXT);
  const rec = await provider.add("alice", { profile: "sealed", ciphertext,
    provenance: { source: "e2e-sealed-test" } });

  // The stored record carries ciphertext only — no plaintext anywhere.
  const stored = await provider.get("alice", rec.id);
  assert.equal(stored.profile, "sealed");
  assert.equal(stored.content, null);
  assert.equal(stored.ciphertext, ciphertext);
  assert.ok(!JSON.stringify(stored).includes(PLAINTEXT));
  assert.ok(!JSON.stringify(await provider.exportAll("alice"))
    .includes(PLAINTEXT));

  // The client key restores the plaintext; any other key fails (GCM auth).
  assert.equal(await open(key, stored.ciphertext), PLAINTEXT);
  await assert.rejects(open(await newKey(), stored.ciphertext));
});

test("e2e sealed (http): same flow through src/server.mjs", async (t) => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { authorization: "Bearer alice",
    "content-type": "application/json" };

  const key = await newKey();
  const ciphertext = await seal(key, PLAINTEXT);

  const created = await fetch(`${base}/records`, { method: "POST", headers,
    body: JSON.stringify({ profile: "sealed", ciphertext,
      provenance: { source: "e2e-sealed-http" } }) });
  assert.equal(created.status, 201);
  const rec = await created.json();
  assert.equal(rec.content, null);

  const res = await fetch(`${base}/records/${rec.id}`, { headers });
  assert.equal(res.status, 200);
  const stored = await res.json();
  assert.equal(stored.profile, "sealed");
  assert.equal(stored.content, null);
  assert.equal(stored.ciphertext, ciphertext);
  assert.ok(!JSON.stringify(stored).includes(PLAINTEXT));

  assert.equal(await open(key, stored.ciphertext), PLAINTEXT);
});
