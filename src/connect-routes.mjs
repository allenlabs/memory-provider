// EdgeEver live-connection routes for the Itnory Worker.
//
// CREDENTIAL INVARIANT (design decision 2026-12-27): connector tokens are
// NEVER stored on the server. base_url and token arrive in the request body,
// are used only inside that one request, and are never written to storage,
// logs, or error messages. The browser keeps the token in localStorage
// (user's choice) so rotation is a client-side operation.
//
// Routes (wired in deploy/cloudflare/worker.mjs):
//   POST /api/connect/edgeever/test  Public. Body { base_url, token }.
//     Validates the credentials against EdgeEver (GET /api/notes?limit=1).
//     400 malformed request; 200 { ok: true } when EdgeEver accepts the
//     token; 200 { ok: false, error } when it rejects them or cannot be
//     reached. A completed test is a 200 either way so the landing UI only
//     branches on `ok`. base_url must be a plain http(s) URL: query,
//     fragment, and userinfo are rejected so the appended API path always
//     lands on the intended origin.
//   POST /api/sync/edgeever          Requires the usual Bearer owner auth.
//     Body { base_url, token, record_ids? }. Pushes the owner's active
//     records to EdgeEver through a per-request EdgeEverConnector.
//     Plaintext (assist) records additionally require an active
//     connector_plaintext grant, enforced by the connector itself; without
//     one the record is skipped. Every plaintext push is recorded as an
//     exposure event; if that audit write fails the push is still reported
//     and the record id is listed under `exposure_log_failed`.
//     Upstream failures abort with 502 and partial results.
//
// The module is driver-agnostic: the caller supplies makeDriver() and the
// initialized driver is cached per storage binding (WeakMap keyed on
// env.DB). makeDriver must therefore be consistent for a given binding —
// the Worker always passes () => d1Driver(env.DB).

import {
  EdgeEverConnector,
  EdgeEverApiError,
  ConnectorGrantError,
  hasPlaintextPayload,
  recordToNotePayload,
} from "./connectors/edgeever.mjs";
import {
  resolveProviderMode,
  ProviderModeError,
  InvalidProviderModeError,
  assertNotPortalMode,
  assertModeAllowsOperation,
  assertModeAllowsProfile,
} from "./mode.mjs";

const TEST_PATH = "/api/connect/edgeever/test";
const SYNC_PATH = "/api/sync/edgeever";

const MAX_TOKEN_LENGTH = 512;
const MAX_BASE_URL_LENGTH = 2048;
const MAX_RECORD_IDS = 100;
const MAX_RECORD_ID_LENGTH = 128;

class BadRequest extends Error {}
class StorageUnavailable extends Error {}

async function readJson(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    throw new BadRequest("Invalid JSON body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequest("Expected a JSON object body");
  }
  return body;
}

function parseCredentials(body) {
  const { base_url: baseUrl, token } = body;
  if (typeof baseUrl !== "string" || !baseUrl.trim() ||
      baseUrl.length > MAX_BASE_URL_LENGTH) {
    throw new BadRequest("invalid base_url");
  }
  const trimmedBase = baseUrl.trim();
  // Validate the URL here with static messages: the connector's TypeError
  // messages embed the raw input, which must never echo back (it can carry
  // userinfo credentials). Query, fragment, and userinfo are rejected so the
  // connector's appended path always lands on the intended origin + path.
  // The raw string is checked for ? and # as well: an empty query/fragment
  // parses as "" yet still swallows the appended path during concatenation.
  if (/[?#]/.test(trimmedBase)) throw new BadRequest("invalid base_url");
  let parsed;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new BadRequest("invalid base_url");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new BadRequest("invalid base_url");
  }
  // Surrounding whitespace is stripped; Bearer tokens cannot contain spaces.
  const trimmed = typeof token === "string" ? token.trim() : "";
  if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH || /[\s\x00-\x1f\x7f]/.test(trimmed)) {
    throw new BadRequest("invalid token");
  }
  return { baseUrl: trimmedBase, token: trimmed };
}

function parseRecordIds(body) {
  const ids = body.record_ids;
  if (ids === undefined || ids === null) return null;
  if (!Array.isArray(ids) || ids.length > MAX_RECORD_IDS ||
      !ids.every(id => typeof id === "string" && id.trim() &&
        id.length <= MAX_RECORD_ID_LENGTH)) {
    throw new BadRequest(
      `record_ids must be an array of at most ${MAX_RECORD_IDS} non-empty strings` +
      ` of at most ${MAX_RECORD_ID_LENGTH} characters each`);
  }
  return [...new Set(ids.map(id => id.trim()))];
}

// Constructing the connector re-validates base_url and token. TypeError here
// means the client sent a malformed value -> 400 with a static message (the
// connector's own messages embed the raw input and must not echo back).
function makeConnector(credentials, options) {
  try {
    return new EdgeEverConnector({
      baseUrl: credentials.baseUrl,
      token: credentials.token,
      ...options,
    });
  } catch (e) {
    if (e instanceof TypeError) throw new BadRequest("invalid base_url or token");
    throw e;
  }
}

// Error responses never echo upstream bodies or credential material.
function testFailure(error) {
  if (error instanceof EdgeEverApiError) {
    if (error.status === 401 || error.status === 403) {
      return { ok: false, error: "edgeever_auth_failed" };
    }
    return { ok: false, error: "edgeever_error" };
  }
  return { ok: false, error: "edgeever_unreachable" };
}

async function testConnection(req, fetchImpl) {
  const body = await readJson(req);
  const credentials = parseCredentials(body);
  const connector = makeConnector(credentials, { fetch: fetchImpl });
  try {
    await connector.list({ limit: 1 });
  } catch (e) {
    return Response.json(testFailure(e));
  }
  // No base_url echo: responses must not carry credential material.
  return Response.json({ ok: true });
}

const driverCache = new WeakMap();

async function initDriver(makeDriver) {
  try {
    const driver = makeDriver();
    await driver.init();
    return driver;
  } catch {
    throw new StorageUnavailable();
  }
}

async function driverFor(env, makeDriver) {
  const key = env?.DB ?? null;
  if (key === null || (typeof key !== "object" && typeof key !== "function")) {
    return initDriver(makeDriver);
  }
  let pending = driverCache.get(key);
  if (!pending) {
    pending = initDriver(makeDriver);
    driverCache.set(key, pending);
    pending.catch(() => driverCache.delete(key));
  }
  return pending;
}

async function syncNow(req, env, { owner, makeDriver, fetch: fetchImpl }) {
  if (!owner) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const providerMode = resolveProviderMode(env);
  const body = await readJson(req);
  const credentials = parseCredentials(body);
  const recordIds = parseRecordIds(body);

  if (providerMode === "sealed" && body.plaintext === true) {
    assertModeAllowsOperation(providerMode, "connected", "connector plaintext sync", env);
  }

  const driver = await driverFor(env, makeDriver);
  const allRecords = await driver.listRecords(owner);
  const grants = providerMode === "sealed" ? [] : await driver.listGrants(owner);

  let targets;
  const skipped = [];
  if (recordIds) {
    const byId = new Map(allRecords.map(r => [r.id, r]));
    targets = [];
    for (const id of recordIds) {
      const record = byId.get(id);
      if (!record || record.status !== "active") {
        skipped.push({ record_id: id, reason: "not found or inactive" });
      } else {
        targets.push(record);
      }
    }
  } else {
    targets = allRecords.filter(r => r.status === "active");
  }

  if (providerMode === "sealed") {
    for (const record of targets) {
      if (hasPlaintextPayload(record)) {
        assertModeAllowsOperation(providerMode, "connected", "connector plaintext sync", env);
      }
      assertModeAllowsProfile(providerMode, record.profile, env, `${record.profile} connector sync`);
    }
  } else if (providerMode === "connected") {
    for (const record of targets) {
      assertModeAllowsProfile(providerMode, record.profile, env, `${record.profile} connector sync`);
    }
  }

  const connector = makeConnector(credentials, { grants, fetch: fetchImpl });
  const results = [];
  const exposureLogFailed = [];
  for (const record of targets) {
    // Pre-validate with the connector's own rules so a malformed record is
    // skipped locally and never reaches the network.
    try {
      recordToNotePayload(record);
    } catch {
      skipped.push({ record_id: record.id ?? null, reason: "invalid record" });
      continue;
    }
    const plaintext = hasPlaintextPayload(record);
    let noteId;
    try {
      ({ noteId } = await connector.save(record));
    } catch (e) {
      if (e instanceof ConnectorGrantError) {
        skipped.push({ record_id: record.id, reason: "connector_plaintext grant required" });
        continue;
      }
      // Upstream rejection or network failure: abort with partial results.
      const error = e instanceof EdgeEverApiError &&
        (e.status === 401 || e.status === 403)
        ? "edgeever_auth_failed"
        : "edgeever_upstream";
      return Response.json(
        { error, pushed: results.length, results, skipped },
        { status: 502 },
      );
    }
    if (plaintext) {
      // The push already happened; a failed audit write must not turn into a
      // bare 500 that hides the result and invites duplicate retries.
      try {
        await driver.addExposure({
          record_id: record.id,
          kind: "connector-sync-plaintext",
          owner,
          grantee: "edgeever",
          at: new Date().toISOString(),
        });
      } catch {
        exposureLogFailed.push(record.id);
      }
    }
    results.push({ record_id: record.id, note_id: noteId });
  }

  const response = {
    ok: true,
    pushed: results.length,
    results,
    skipped,
    synced_at: new Date().toISOString(),
  };
  if (exposureLogFailed.length) response.exposure_log_failed = exposureLogFailed;
  return Response.json(response);
}

// Returns a Response when the request matches a connection route, else null.
// `deps.fetch` is resolved at call time so tests can substitute a mock.
export async function handleConnectRoutes(req, env, deps = {}) {
  if (req.method !== "POST") return null;
  const { pathname } = new URL(req.url);
  if (pathname !== TEST_PATH && pathname !== SYNC_PATH) return null;

  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const { owner = null, makeDriver } = deps;
  try {
    const providerMode = resolveProviderMode(env);
    assertNotPortalMode(
      providerMode,
      pathname === TEST_PATH ? "connector test" : "connector sync",
      env,
    );
    if (pathname === TEST_PATH) {
      return await testConnection(req, fetchImpl);
    }
    if (typeof makeDriver !== "function") {
      return Response.json({ error: "Storage unavailable" }, { status: 503 });
    }
    return await syncNow(req, env, { owner, makeDriver, fetch: fetchImpl });
  } catch (e) {
    if (e instanceof ProviderModeError) {
      return Response.json(e.toJSON(), { status: 403 });
    }
    if (e instanceof InvalidProviderModeError) {
      return Response.json({ error: e.message, code: e.code }, { status: 500 });
    }
    if (e instanceof BadRequest) {
      return Response.json({ error: e.message }, { status: 400 });
    }
    if (e instanceof StorageUnavailable) {
      return Response.json({ error: "Storage unavailable" }, { status: 503 });
    }
    // Never leak internals (which could contain credential material).
    return Response.json({ error: "internal error" }, { status: 500 });
  }
}
