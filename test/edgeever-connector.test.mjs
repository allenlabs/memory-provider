import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EdgeEverConnector,
  ConnectorGrantError,
  EdgeEverApiError,
  CONNECTOR_PLAINTEXT_GRANT,
  hasPlaintextPayload,
  hasActiveConnectorPlaintextGrant,
} from "../src/connectors/edgeever.mjs";

const BASE_URL = "https://edgeever.example.test";
const TOKEN = "test-bearer-token";

function makeSealedRecord(overrides = {}) {
  return {
    id: "rec-sealed-1",
    owner: "alice",
    profile: "sealed",
    content: null,
    ciphertext: "ZW5jcnlwdGVkLXBheWxvYWQ",
    type: "fact",
    provenance: { source: "client-device" },
    derived_from: [],
    supersedes: null,
    status: "active",
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makePlaintextRecord(overrides = {}) {
  return {
    id: "rec-plain-1",
    owner: "alice",
    profile: "assist",
    content: "Alice prefers window seats on morning flights.",
    ciphertext: null,
    type: "preference",
    provenance: { source: "assistant" },
    derived_from: ["rec-sealed-1"],
    supersedes: null,
    status: "active",
    created_at: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

function makeGrant(overrides = {}) {
  return {
    id: "grant-1",
    owner: "alice",
    kind: CONNECTOR_PLAINTEXT_GRANT,
    grantee: "edgeever",
    scope: "all",
    expires_at: null,
    revoked: false,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

// Stateful in-memory EdgeEver REST (/api/notes) mock over fetch.
function createMockEdgeEver({ expectedToken = TOKEN } = {}) {
  const notes = new Map();
  const requests = [];
  let seq = 1;

  const mockFetch = async (url, init = {}) => {
    const parsedUrl = new URL(url);
    const method = (init.method ?? "GET").toUpperCase();
    const headers = init.headers ?? {};
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method, url, path: parsedUrl.pathname + parsedUrl.search, headers, body });

    if (headers.authorization !== `Bearer ${expectedToken}`) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }

    const noteMatch = /^\/api\/notes\/([^/]+)$/.exec(parsedUrl.pathname);

    if (method === "POST" && parsedUrl.pathname === "/api/notes") {
      const id = body.id ?? `note-${seq++}`;
      const stored = {
        ...body,
        id,
        created_at: body.metadata?.created_at ?? "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
      };
      notes.set(id, stored);
      return new Response(JSON.stringify(stored), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }

    if (method === "GET" && parsedUrl.pathname === "/api/notes") {
      let list = [...notes.values()];
      const tag = parsedUrl.searchParams.get("tag");
      if (tag) list = list.filter((n) => Array.isArray(n.tags) && n.tags.includes(tag));
      return new Response(JSON.stringify({ notes: list }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (method === "GET" && noteMatch) {
      const id = decodeURIComponent(noteMatch[1]);
      const found = notes.get(id);
      if (!found) {
        return new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(found), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (method === "PUT" && noteMatch) {
      const id = decodeURIComponent(noteMatch[1]);
      if (!notes.has(id)) {
        return new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      const updated = { ...body, id, updated_at: "2026-01-03T00:00:00.000Z" };
      notes.set(id, updated);
      return new Response(JSON.stringify(updated), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (method === "DELETE" && noteMatch) {
      const id = decodeURIComponent(noteMatch[1]);
      if (!notes.delete(id)) {
        return new Response(JSON.stringify({ error: "not found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 204 });
    }

    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  };

  return { mockFetch, notes, requests };
}

test("constructor supports positional and options forms, validates inputs, hides token", () => {
  const { mockFetch } = createMockEdgeEver();

  const c1 = new EdgeEverConnector(`${BASE_URL}///`, TOKEN, { fetch: mockFetch });
  assert.equal(c1.baseUrl, BASE_URL);
  assert.ok(!JSON.stringify(c1).includes(TOKEN));
  assert.ok(!Object.keys(c1).includes("token"));

  const c2 = new EdgeEverConnector({ baseUrl: `${BASE_URL}/v1/`, token: TOKEN, fetch: mockFetch });
  assert.equal(c2.baseUrl, `${BASE_URL}/v1`);

  assert.throws(() => new EdgeEverConnector("", TOKEN, { fetch: mockFetch }), TypeError);
  assert.throws(() => new EdgeEverConnector("ftp://invalid.test", TOKEN, { fetch: mockFetch }), TypeError);
  assert.throws(() => new EdgeEverConnector(BASE_URL, "", { fetch: mockFetch }), TypeError);
  assert.throws(() => new EdgeEverConnector(BASE_URL, TOKEN, { fetch: "not-a-fn" }), TypeError);
});

test("ciphertext-only MemoryRecord CRUD (save, read, list, update, delete) works without plaintext grant", async () => {
  const { mockFetch, requests } = createMockEdgeEver();
  const connector = new EdgeEverConnector(BASE_URL, TOKEN, { fetch: mockFetch });

  const sealed = makeSealedRecord();
  const saved = await connector.save(sealed);
  assert.equal(saved.noteId, sealed.id);
  assert.deepEqual(saved.record, sealed);

  // Verify outbound POST request
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url, `${BASE_URL}/api/notes`);
  assert.equal(requests[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(requests[0].headers["content-type"], "application/json");
  assert.equal(requests[0].body.body, sealed.ciphertext);
  assert.equal(requests[0].body.metadata.payload_mode, "ciphertext");
  assert.ok(!("content" in requests[0].body.metadata));

  // Read back
  const loaded = await connector.read(saved.noteId);
  assert.deepEqual(loaded, sealed);
  assert.deepEqual(await connector.get(saved.noteId), sealed);
  assert.equal(await connector.read("non-existent-id"), null);

  // List with tag filter
  const listed = await connector.list({ tag: "ams:profile:sealed" });
  assert.deepEqual(listed, [sealed]);

  // Update ciphertext record
  const updatedRecord = makeSealedRecord({
    ciphertext: "bmV3LWNpcGhlcnRleHQ",
    supersedes: sealed.id,
  });
  const updated = await connector.update(saved.noteId, updatedRecord);
  assert.equal(updated.noteId, saved.noteId);
  assert.deepEqual(updated.record, updatedRecord);
  assert.deepEqual(await connector.read(saved.noteId), updatedRecord);

  // Delete note (true first time, false when already gone)
  assert.equal(await connector.delete(saved.noteId), true);
  assert.equal(await connector.read(saved.noteId), null);
  assert.equal(await connector.delete(saved.noteId), false);
});

test("plaintext payload save is rejected without connector_plaintext grant and makes no HTTP request", async () => {
  const { mockFetch, requests } = createMockEdgeEver();
  const connector = new EdgeEverConnector(BASE_URL, TOKEN, { fetch: mockFetch });

  // No grants at all
  await assert.rejects(
    connector.save(makePlaintextRecord()),
    (err) => err instanceof ConnectorGrantError && /connector_plaintext/.test(err.message),
  );

  // Record omitting profile but carrying plaintext content
  await assert.rejects(
    connector.save({ id: "rec-raw", owner: "alice", content: "secret plaintext" }),
    ConnectorGrantError,
  );

  // Record with BOTH ciphertext and plaintext content still requires grant
  await assert.rejects(
    connector.save(makeSealedRecord({ content: "leaked plaintext" })),
    ConnectorGrantError,
  );

  // Non-connector_plaintext grants (assist, share, training) do NOT authorize connector plaintext
  await assert.rejects(
    connector.save(makePlaintextRecord(), {
      grants: [
        makeGrant({ kind: "assist" }),
        makeGrant({ kind: "share" }),
        makeGrant({ kind: "training" }),
      ],
    }),
    ConnectorGrantError,
  );

  // Zero outbound requests were sent
  assert.equal(requests.length, 0);
});

test("revoked, inactive, expired, wrong-scope, wrong-owner, or wrong-grantee grants reject plaintext", async () => {
  const { mockFetch, requests } = createMockEdgeEver();
  const connector = new EdgeEverConnector(BASE_URL, TOKEN, { fetch: mockFetch });
  const plain = makePlaintextRecord();

  const invalidGrants = [
    ["revoked", makeGrant({ revoked: true })],
    ["inactive (imported)", makeGrant({ active: false })],
    ["expired", makeGrant({ expires_at: "2020-01-01T00:00:00.000Z" })],
    ["invalid expires_at", makeGrant({ expires_at: "not-a-date" })],
    ["out of scope", makeGrant({ scope: ["other-record-id"] })],
    ["different owner", makeGrant({ owner: "bob" })],
    ["different grantee", makeGrant({ grantee: "other-connector" })],
  ];

  for (const [label, grant] of invalidGrants) {
    await assert.rejects(
      connector.save(plain, { grants: [grant] }),
      ConnectorGrantError,
      `expected rejection for ${label} grant`,
    );
  }

  assert.equal(requests.length, 0);
});

test("plaintext payload save and update succeed with active connector_plaintext grant", async () => {
  const { mockFetch, requests } = createMockEdgeEver();
  const plain = makePlaintextRecord();
  const grant = makeGrant({
    scope: [plain.id],
    expires_at: "2099-01-01T00:00:00.000Z",
  });
  const connector = new EdgeEverConnector({
    baseUrl: BASE_URL,
    token: TOKEN,
    fetch: mockFetch,
    grants: [grant],
  });

  const saved = await connector.save(plain);
  assert.equal(saved.noteId, plain.id);
  assert.deepEqual(saved.record, plain);
  assert.equal(requests[0].body.body, plain.content);
  assert.equal(requests[0].body.metadata.payload_mode, "plaintext");

  const loaded = await connector.read(saved.noteId);
  assert.deepEqual(loaded, plain);

  // Update with plaintext also enforces grant: rejected when per-call grants override to []
  await assert.rejects(
    connector.update(saved.noteId, makePlaintextRecord({ content: "updated secret" }), {
      grants: [],
    }),
    ConnectorGrantError,
  );
  assert.equal(requests.length, 2); // only POST + GET so far

  // Update succeeds when active grant is present
  const updatedRec = makePlaintextRecord({ content: "updated secret" });
  const updated = await connector.update(saved.noteId, updatedRec);
  assert.deepEqual(updated.record, updatedRec);
  assert.deepEqual(await connector.read(saved.noteId), updatedRec);
});

test("async grant resolver function can authorize plaintext dynamically", async () => {
  const { mockFetch } = createMockEdgeEver();
  let grantActive = false;
  const connector = new EdgeEverConnector(BASE_URL, TOKEN, {
    fetch: mockFetch,
    grants: async (owner) => (grantActive ? [makeGrant({ owner })] : []),
  });

  const plain = makePlaintextRecord();
  await assert.rejects(connector.save(plain), ConnectorGrantError);

  grantActive = true;
  const saved = await connector.save(plain);
  assert.deepEqual(saved.record, plain);
});

test("rejects forgotten or empty MemoryRecords before sending HTTP requests", async () => {
  const { mockFetch, requests } = createMockEdgeEver();
  const connector = new EdgeEverConnector(BASE_URL, TOKEN, {
    fetch: mockFetch,
    grants: [makeGrant()],
  });

  await assert.rejects(
    connector.save(makeSealedRecord({ status: "forgotten", ciphertext: null, content: null })),
    /forgotten/,
  );
  await assert.rejects(
    connector.save(makeSealedRecord({ ciphertext: null, content: null })),
    /ciphertext or content/,
  );
  await assert.rejects(
    connector.save(makePlaintextRecord({ content: null, ciphertext: "abc" })),
    /assist MemoryRecord requires content/,
  );
  assert.equal(requests.length, 0);
});

test("URL-encodes note IDs and handles wrapped responses and HTTP errors", async () => {
  const seenUrls = [];
  const customFetch = async (url, init) => {
    seenUrls.push({ url, method: init.method });
    if (init.method === "GET" && url.includes("wrapped")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          note: {
            id: "note/with space",
            body: "Y2lwaGVydGV4dA",
            tags: ["ams", "ams:profile:sealed", "ams:type:fact"],
          },
        }),
      };
    }
    if (init.method === "GET" && url.endsWith("/api/notes")) {
      return new Response(JSON.stringify([{ id: "n1", body: "ct-1", tags: ["ams:profile:sealed"] }]), {
        status: 200,
      });
    }
    return new Response("upstream failure", { status: 502, statusText: "Bad Gateway" });
  };

  const connector = new EdgeEverConnector(BASE_URL, TOKEN, { fetch: customFetch });

  const wrapped = await connector.read("wrapped/with space");
  assert.equal(seenUrls[0].url, `${BASE_URL}/api/notes/wrapped%2Fwith%20space`);
  assert.equal(wrapped.id, "note/with space");
  assert.equal(wrapped.profile, "sealed");
  assert.equal(wrapped.ciphertext, "Y2lwaGVydGV4dA");
  assert.equal(wrapped.content, null);

  const list = await connector.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].ciphertext, "ct-1");

  await assert.rejects(
    connector.save(makeSealedRecord()),
    (err) =>
      err instanceof EdgeEverApiError &&
      err.status === 502 &&
      err.body === "upstream failure" &&
      err.method === "POST" &&
      err.path === "/api/notes",
  );
});

test("HTTP 401 surfaces EdgeEverApiError with status", async () => {
  const { mockFetch } = createMockEdgeEver({ expectedToken: "other-token" });
  const connector = new EdgeEverConnector(BASE_URL, TOKEN, { fetch: mockFetch });

  await assert.rejects(
    connector.read("rec-1"),
    (err) => err instanceof EdgeEverApiError && err.status === 401,
  );
});

test("helper functions accurately detect plaintext and active grants", () => {
  assert.equal(hasPlaintextPayload(makeSealedRecord()), false);
  assert.equal(hasPlaintextPayload(makePlaintextRecord()), true);
  assert.equal(hasPlaintextPayload({ content: "text" }), true);
  assert.equal(hasActiveConnectorPlaintextGrant([makeGrant()], makePlaintextRecord()), true);
  assert.equal(hasActiveConnectorPlaintextGrant([], makePlaintextRecord()), false);
});
