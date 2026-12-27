// Cloudflare Worker entry: D1-backed provider for self-deployment.
// Deploy with wrangler; see wrangler.toml.example.
import { Provider } from "../../src/store.mjs";
import { d1Driver } from "../../src/drivers/d1.mjs";
import { NotionConnector } from "../../src/connectors/notion.mjs";
import { allowsPlaintext } from "../../src/connectors/plaintext.mjs";
import { handleConnectRoutes } from "../../src/connect-routes.mjs";
import { handleAdmin, handleRedeem, WAITLIST_DDL } from "./invites.mjs";
import { landing } from "./landing.mjs";

const NO_STORE = { "Cache-Control": "no-store" };

function jsonResponse(data, status = 200, headers = undefined) {
  return Response.json(data, headers ? { status, headers } : { status });
}

function isValidSecretString(value, maxLen) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLen &&
    !/[\s\x00-\x1f]/.test(value);
}

function redactToken(message, token) {
  if (typeof message !== "string") return "Notion request failed";
  return token ? message.split(token).join("[redacted]") : message;
}

async function parseObjectBody(req, { allowEmpty = false } = {}) {
  const type = req.headers.get("content-type") ?? "";
  if (/^(application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type)) {
    const form = await req.formData();
    return Object.fromEntries(form.entries());
  }
  const raw = await req.text();
  if (!raw.trim()) {
    if (allowEmpty) return {};
    throw new Error("Empty request body");
  }
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Expected JSON object");
  return parsed;
}

async function joinWaitlist(req, db) {
  const type = req.headers.get("content-type") ?? "";
  let value;
  try {
    value = /^(application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type)
      ? (await req.formData()).get("email")
      : (await req.json())?.email;
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  const [local, domain, extra] = email.split("@");
  const atom = /^[a-z0-9_+%!'#$&*=^~|{}?`/-]+$/;
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (email.length > 254 || local.length > 64 || extra !== undefined ||
      !local.split(".").every(part => atom.test(part)) ||
      !domain?.includes(".") || !domain.split(".").every(part => label.test(part))) {
    return Response.json({ error: "Invalid email" }, { status: 400 });
  }

  try {
    await db.prepare(WAITLIST_DDL).run();
    await db.prepare("INSERT INTO itnory_waitlist (email) VALUES (?) ON CONFLICT(email) DO NOTHING")
      .bind(email).run();
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Waitlist unavailable" }, { status: 503 });
  }
}

async function testNotionToken(req, env) {
  let body;
  try {
    body = await parseObjectBody(req);
  } catch {
    return jsonResponse({ error: "Invalid request" }, 400, NO_STORE);
  }

  const rawToken = body.token;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!isValidSecretString(token, 512)) {
    return jsonResponse({ error: "Valid token required" }, 400, NO_STORE);
  }

  const rawDbId = body.database_id ?? body.databaseId;
  let databaseId = null;
  if (rawDbId !== undefined && rawDbId !== null && rawDbId !== "") {
    if (typeof rawDbId !== "string") {
      return jsonResponse({ error: "Valid database_id required" }, 400, NO_STORE);
    }
    const trimmed = rawDbId.trim();
    if (!isValidSecretString(trimmed, 128)) {
      return jsonResponse({ error: "Valid database_id required" }, 400, NO_STORE);
    }
    databaseId = trimmed;
  }

  const fetcher = typeof env?.fetch === "function" ? env.fetch : globalThis.fetch;
  const endpoint = databaseId
    ? `https://api.notion.com/v1/databases/${encodeURIComponent(databaseId)}`
    : "https://api.notion.com/v1/users/me";

  let response;
  try {
    response = await fetcher(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Notion-Version": "2022-06-28",
      },
    });
  } catch {
    return jsonResponse(
      { ok: false, valid: false, provider: "notion", error: "Notion API unreachable" },
      502,
      NO_STORE,
    );
  }

  if (response.ok) {
    const data = await response.json().catch(() => ({}));
    if (databaseId) {
      const title = Array.isArray(data?.title)
        ? data.title.map(t => t?.plain_text ?? t?.text?.content ?? "").join("") || null
        : null;
      return jsonResponse({
        ok: true,
        valid: true,
        provider: "notion",
        database_id: databaseId,
        database_title: title,
      }, 200, NO_STORE);
    }
    return jsonResponse({
      ok: true,
      valid: true,
      provider: "notion",
      bot_name: typeof data?.name === "string" ? data.name : null,
      workspace_name: typeof data?.bot?.workspace_name === "string" ? data.bot.workspace_name : null,
    }, 200, NO_STORE);
  }

  if (response.status === 401) {
    return jsonResponse({
      ok: false,
      valid: false,
      provider: "notion",
      status: 401,
      error: "Invalid Notion token",
    }, 200, NO_STORE);
  }

  if (databaseId && (response.status === 403 || response.status === 404)) {
    return jsonResponse({
      ok: false,
      valid: false,
      provider: "notion",
      database_id: databaseId,
      status: response.status,
      error: "Notion database not found or not accessible",
    }, 200, NO_STORE);
  }

  return jsonResponse({
    ok: false,
    valid: false,
    provider: "notion",
    status: response.status,
    error: `Notion API failed (HTTP ${response.status})`,
  }, 502, NO_STORE);
}

async function syncNotion(req, env, owner, provider) {
  let body;
  try {
    body = await parseObjectBody(req);
  } catch {
    return jsonResponse({ error: "Invalid request" }, 400, NO_STORE);
  }

  const rawToken = body.token;
  const rawDbId = body.database_id ?? body.databaseId;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  const databaseId = typeof rawDbId === "string" ? rawDbId.trim() : "";
  if (!isValidSecretString(token, 512) || !isValidSecretString(databaseId, 128)) {
    return jsonResponse({ error: "Valid token and database_id required" }, 400, NO_STORE);
  }

  const rawIds = body.record_ids ?? body.recordIds;
  if (rawIds !== undefined &&
      (!Array.isArray(rawIds) || !rawIds.every(id => typeof id === "string" && id.trim()))) {
    return jsonResponse(
      { error: "record_ids must be an array of non-empty strings" },
      400,
      NO_STORE,
    );
  }

  const connector = new NotionConnector({
    token,
    databaseId,
    fetch: typeof env?.fetch === "function" ? env.fetch : globalThis.fetch,
  });

  const allRecords = await provider.db.listRecords(owner);
  const grants = await provider.db.listGrants(owner);
  const results = [];
  const skipped = [];

  let targets;
  if (rawIds) {
    const byId = new Map(allRecords.map(r => [r.id, r]));
    const seen = new Set();
    targets = [];
    for (const id of rawIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const rec = byId.get(id);
      if (!rec || rec.status !== "active") {
        skipped.push({ record_id: id, reason: "not found or inactive" });
      } else {
        targets.push(rec);
      }
    }
  } else {
    targets = allRecords.filter(r => r.status === "active");
  }

  for (const record of targets) {
    const isPlaintext = record.payload != null || record.content != null;
    const grant = isPlaintext
      ? grants.find(g => allowsPlaintext(g, record, "notion"))
      : undefined;
    try {
      const page = await connector.save(record, { grant });
      if (isPlaintext) {
        await provider.db.addExposure({
          record_id: record.id,
          kind: "connector-sync-plaintext",
          owner,
          grantee: "notion",
          at: new Date().toISOString(),
        });
      }
      results.push({
        record_id: record.id,
        page_id: page?.id ?? null,
        profile: record.profile,
      });
    } catch (err) {
      if (err.message === "active connector_plaintext grant required" ||
          err.message.endsWith("rejects plaintext")) {
        skipped.push({ record_id: record.id, reason: err.message });
      } else {
        return jsonResponse(
          { error: redactToken(err?.message, token), pushed: results.length, results, skipped },
          502,
          NO_STORE,
        );
      }
    }
  }

  return jsonResponse({
    ok: true,
    provider: "notion",
    database_id: databaseId,
    pushed: results.length,
    results,
    skipped,
    synced_at: new Date().toISOString(),
  }, 200, NO_STORE);
}

const providers = new WeakMap();
function getProvider(db) {
  let pending = providers.get(db);
  if (!pending) {
    pending = new Provider(d1Driver(db)).init().catch(err => {
      providers.delete(db);
      throw err;
    });
    providers.set(db, pending);
  }
  return pending;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const { pathname } = url;
    if (req.method === "GET" && pathname === "/")
      return landing(url.searchParams.get("lang"), req.headers.get("Accept-Language"));
    if (req.method === "GET" && pathname === "/health")
      return Response.json({ status: "ok" });
    if (req.method === "POST" && pathname === "/api/waitlist")
      return joinWaitlist(req, env.DB);
    if (pathname.startsWith("/api/admin/"))
      return handleAdmin(req, env, pathname);
    if (req.method === "POST" && pathname === "/api/invites/redeem")
      return handleRedeem(req, env);

    const owner = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1]?.trim();

    // EdgeEver live connection: credentials arrive per request and are
    // never stored (see src/connect-routes.mjs).
    const connect = await handleConnectRoutes(req, env, {
      owner: owner || null,
      makeDriver: () => d1Driver(env.DB),
      ...(typeof env?.fetch === "function" ? { fetch: env.fetch } : {}),
    });
    if (connect) return connect;
    if (!owner) return Response.json({ error: "unauthorized" }, { status: 401 });

    if (req.method === "POST" && pathname === "/api/connect/notion/test")
      return testNotionToken(req, env);
    if (req.method === "POST" && pathname === "/api/sync/notion") {
      if (!env?.DB) return Response.json({ error: "Storage unavailable" }, { status: 503 });
      const provider = await getProvider(env.DB);
      return syncNotion(req, env, owner, provider);
    }

    if (!env?.DB) return Response.json({ error: "Storage unavailable" }, { status: 503 });
    const provider = await getProvider(env.DB);
    const [_, resource, id] = pathname.split("/");
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    try {
      if (req.method === "POST" && resource === "import")
        return Response.json(await provider.importAll(owner, body));
      if (req.method === "POST" && resource === "records")
        return Response.json(await provider.add(owner, body), { status: 201 });
      if (req.method === "GET" && resource === "records" && id)
        return Response.json(await provider.get(owner, id, req.headers.get("x-grantee")));
      if (req.method === "POST" && resource === "search")
        return Response.json(await provider.search(owner, body.query ?? ""));
      if (req.method === "POST" && resource === "grants")
        return Response.json(await provider.createGrant(owner, body), { status: 201 });
      if (req.method === "DELETE" && resource === "grants")
        return Response.json(await provider.revokeGrant(owner, id));
      if (req.method === "DELETE" && resource === "records")
        return Response.json(await provider.forget(owner, id));
      if (req.method === "GET" && resource === "export")
        return Response.json(await provider.exportAll(owner));
      return Response.json({ error: "not found" }, { status: 404 });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 400 });
    }
  },
};
