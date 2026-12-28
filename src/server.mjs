import { createServer } from "node:http";
import { Provider, parseListQuery } from "./store.mjs";
import { authenticateRequest } from "./auth.mjs";
import {
  resolveProviderMode,
  ProviderModeError,
  InvalidProviderModeError,
  createPortalModeError,
  isDataApiPath,
} from "./mode.mjs";
import {
  MemoryRateLimiter,
  clientIpOf,
  parsePositiveInt,
  rateLimitHeaders,
  rateLimitKey,
  DEFAULT_API_LIMIT_PER_MIN,
} from "./rate-limit.mjs";

const send = (res, code, body, extraHeaders = {}) => {
  res.writeHead(code, { "content-type": "application/json", ...extraHeaders });
  res.end(JSON.stringify(body));
};

// When env.AUTH_JWKS_URL is set, Bearer JWTs are verified against the Allen
// Labs JWKS endpoint and the owner id is extracted from `sub`. When unset,
// the raw Bearer token is accepted as the owner id for local development only.
export function createAppServer({
  provider,
  env = process.env,
  rateLimiter = new MemoryRateLimiter(),
  fetch: fetchImpl,
  now = () => Date.now(),
} = {}) {
  let defaultProvider = provider ?? null;
  return createServer(async (req, res) => {
    let providerMode;
    try {
      providerMode = resolveProviderMode(env);
    } catch (err) {
      if (err instanceof InvalidProviderModeError) {
        return send(res, 500, { error: err.message, code: err.code }, { "cache-control": "no-store" });
      }
      throw err;
    }
    const currentNow = now();
    const ip = clientIpOf(req);
    const limit = parsePositiveInt(env?.RATE_LIMIT_PER_MIN, DEFAULT_API_LIMIT_PER_MIN);
    if (providerMode === "portal") {
      const rl = rateLimiter.check(
        rateLimitKey("api", ip, null),
        { limit, now: currentNow },
      );
      const rlHeaders = rateLimitHeaders(rl);
      if (!rl.allowed) {
        return send(res, 429, { error: "rate limit exceeded", retry_after: rl.retryAfter }, rlHeaders);
      }
      const pathname = new URL(req.url, "http://localhost").pathname;
      if (isDataApiPath(pathname)) {
        const err = createPortalModeError(`${req.method} ${pathname}`, env);
        return send(res, 403, err.toJSON(), { "cache-control": "no-store", ...rlHeaders });
      }
      return send(res, 404, { error: "not found" }, rlHeaders);
    }

    if (!defaultProvider) {
      defaultProvider = new Provider(undefined, { mode: providerMode, env });
    }
    const activeProvider = defaultProvider.mode === providerMode
      ? defaultProvider
      : new Provider(defaultProvider.db, {
          maxRecordsPerUser: defaultProvider.maxRecordsPerUser,
          maxRecordBytes: defaultProvider.maxRecordBytes,
          mode: providerMode,
          env,
        });

    const auth = await authenticateRequest(req, env, {
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
      now: currentNow,
    });
    const rl = rateLimiter.check(
      rateLimitKey("api", ip, auth.ok ? auth.owner : null),
      { limit, now: currentNow },
    );
    const rlHeaders = rateLimitHeaders(rl);
    if (!rl.allowed) {
      return send(res, 429, { error: "rate limit exceeded", retry_after: rl.retryAfter }, rlHeaders);
    }
    if (!auth.ok) {
      return send(res, auth.status, { error: auth.error }, { "cache-control": "no-store", ...rlHeaders });
    }
    const owner = auth.owner;

    // Buffer the whole body before parsing: a request arrives as many
    // chunks and parsing per chunk breaks any payload split across them.
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    if (chunks.length) {
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(res, 400, { error: "invalid JSON body" }, rlHeaders);
      }
    }
    const url = new URL(req.url, "http://localhost");
    const trimmedPath = url.pathname.length > 1
      ? url.pathname.replace(/\/+$/, "")
      : url.pathname;
    const [, resource, id, sub, extra] = trimmedPath.split("/");
    try {
      if (req.method === "POST" && resource === "import" && !id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.importAll(owner, body), rlHeaders);
      if (req.method === "POST" && resource === "records" && !id && !sub && extra === undefined)
        return send(res, 201, await activeProvider.add(owner, body), rlHeaders);
      if (req.method === "GET" && resource === "records" && !id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.list(owner, parseListQuery(url.searchParams)), rlHeaders);
      if (req.method === "GET" && resource === "records" && id && sub === "explain" && extra === undefined)
        return send(res, 200, await activeProvider.explain(owner, id), rlHeaders);
      if (req.method === "GET" && resource === "records" && id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.get(owner, id, req.headers["x-grantee"]), rlHeaders);
      if (req.method === "POST" && resource === "search" && !id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.search(owner, body.query ?? ""), rlHeaders);
      if (req.method === "POST" && resource === "grants" && !id && !sub && extra === undefined)
        return send(res, 201, await activeProvider.createGrant(owner, body), rlHeaders);
      if (req.method === "DELETE" && resource === "grants" && id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.revokeGrant(owner, id), rlHeaders);
      if (req.method === "DELETE" && resource === "records" && id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.forget(owner, id), rlHeaders);
      if (req.method === "GET" && resource === "explain" && id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.explain(owner, id), rlHeaders);
      if (req.method === "GET" && resource === "export" && !id && !sub && extra === undefined)
        return send(res, 200, await activeProvider.exportAll(owner), rlHeaders);
      return send(res, 404, { error: "not found" }, rlHeaders);
    } catch (e) {
      if (e instanceof ProviderModeError) {
        return send(res, 403, e.toJSON(), rlHeaders);
      }
      return send(res, 400, { error: e.message }, rlHeaders);
    }
  });
}

export const server = createAppServer();

if (import.meta.url === `file://${process.argv[1]}`)
  server.listen(process.env.PORT ?? 8787,
    () => console.log("memory-provider listening"));
