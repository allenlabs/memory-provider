// Regression tests for HTTP body parsing in src/server.mjs: the body must
// be buffered across chunks and parsed once, not parsed per chunk.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { server } from "../src/server.mjs";

let base;
before(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => {
  server.close(resolve);
  server.closeAllConnections();
}));

const HEADERS = { authorization: "Bearer alice",
  "content-type": "application/json" };

// POST writing the body in slices, yielding between writes so the server
// receives it as multiple chunks. Without a Content-Length the client
// uses chunked transfer encoding.
function postSliced(path, payload, sliceSize) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method: "POST",
      headers: HEADERS }, res => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => resolve({ status: res.statusCode,
        body: JSON.parse(data) }));
    });
    req.on("error", reject);
    (async () => {
      for (let i = 0; i < payload.length; i += sliceSize) {
        req.write(payload.slice(i, i + sliceSize));
        await new Promise(r => setImmediate(r));
      }
      req.end();
    })().catch(reject);
  });
}

test("large payload split across many chunks parses and round-trips", async () => {
  // 128KB ciphertext: far larger than a single socket read (64KB), so the
  // body cannot arrive as one chunk. Still under the Provider's default
  // 256KB per-record size cap.
  const ciphertext = "x".repeat(128 * 1024);
  const payload = JSON.stringify({ profile: "sealed", ciphertext,
    provenance: { source: "server-body-test" } });

  const created = await postSliced("/records", payload, 8 * 1024);
  assert.equal(created.status, 201,
    `expected 201, got ${created.status}: ${JSON.stringify(created.body)}`);
  assert.equal(created.body.ciphertext, ciphertext);

  const res = await fetch(`${base}/records/${created.body.id}`,
    { headers: HEADERS });
  assert.equal(res.status, 200);
  const stored = await res.json();
  assert.equal(stored.ciphertext.length, ciphertext.length);
  assert.equal(stored.ciphertext, ciphertext);
});

test("invalid JSON body returns 400, not a crash", async () => {
  const res = await fetch(`${base}/records`, { method: "POST",
    headers: HEADERS, body: "{not json" });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid JSON body");
});

test("empty body is treated as an empty object", async () => {
  const res = await fetch(`${base}/records`, { method: "POST",
    headers: HEADERS });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /provenance\.source required/);
});
