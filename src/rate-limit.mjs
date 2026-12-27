// Fixed-window per-minute rate limiter with D1 counter and in-memory backends.
//
// Keys are scoped by bucket + client IP + owner (or "anon" for public routes).
// Public relay routes (/api/connect/*/test) receive a stricter limit so
// outbound credential checks cannot be abused as an open HTTP relay.

export const WINDOW_MS = 60_000;
export const DEFAULT_API_LIMIT_PER_MIN = 60;
export const DEFAULT_CONNECT_TEST_LIMIT_PER_MIN = 30;

const MAX_MEMORY_ENTRIES = 10_000;

function readHeader(req, name) {
  if (!req?.headers) return "";
  if (typeof req.headers.get === "function") {
    return req.headers.get(name) ?? "";
  }
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] ?? "" : (value ?? "");
}

export function clientIpOf(req) {
  const cfIp = readHeader(req, "cf-connecting-ip");
  const xff = readHeader(req, "x-forwarded-for");
  const raw = cfIp || (xff ? xff.split(",")[0] : "") || req?.socket?.remoteAddress || "unknown";
  const normalized = String(raw).trim().toLowerCase().replace(/^::ffff:/, "");
  if (!normalized || /[\s\x00-\x1f\x7f]/.test(normalized)) return "unknown";
  return normalized.slice(0, 64);
}

export function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return n;
}

export function rateLimitKey(bucket, ip, owner = null) {
  const safeIp = ip || "unknown";
  const safeOwner = owner && typeof owner === "string" ? owner : "anon";
  return `${bucket}:${safeIp}:${safeOwner}`;
}

export function isConnectTestPath(pathname) {
  return /^\/api\/connect\/[^/]+\/test$/.test(pathname);
}

function buildResult(count, limit, windowStart, windowMs, now) {
  const resetAtMs = windowStart + windowMs;
  const retryAfter = Math.max(1, Math.ceil((resetAtMs - now) / 1000));
  const allowed = count <= limit;
  return {
    allowed,
    limit,
    count,
    remaining: Math.max(0, limit - count),
    resetAt: Math.ceil(resetAtMs / 1000),
    retryAfter,
  };
}

export function rateLimitHeaders(result) {
  const headers = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(result.resetAt),
  };
  if (!result.allowed) {
    headers["Retry-After"] = String(result.retryAfter);
    headers["Cache-Control"] = "no-store";
  }
  return headers;
}

export function rateLimitResponse(result) {
  return Response.json(
    { error: "rate limit exceeded", retry_after: result.retryAfter },
    { status: 429, headers: rateLimitHeaders(result) },
  );
}

export class MemoryRateLimiter {
  #buckets = new Map();

  check(key, { limit = DEFAULT_API_LIMIT_PER_MIN, windowMs = WINDOW_MS, now = Date.now() } = {}) {
    const windowStart = Math.floor(now / windowMs) * windowMs;
    if (this.#buckets.size >= MAX_MEMORY_ENTRIES) {
      for (const [k, entry] of this.#buckets) {
        if (entry.windowStart < windowStart) this.#buckets.delete(k);
      }
      if (this.#buckets.size >= MAX_MEMORY_ENTRIES) {
        const oldestKey = this.#buckets.keys().next().value;
        if (oldestKey !== undefined) this.#buckets.delete(oldestKey);
      }
    }
    const existing = this.#buckets.get(key);
    let count;
    if (existing && existing.windowStart === windowStart) {
      count = existing.count + 1;
      existing.count = count;
    } else {
      count = 1;
      this.#buckets.set(key, { windowStart, count });
    }
    return buildResult(count, limit, windowStart, windowMs, now);
  }

  reset() {
    this.#buckets.clear();
  }
}

const d1Initialized = new WeakMap();
const d1LastPrunedWindow = new WeakMap();

async function ensureD1Table(db) {
  let pending = d1Initialized.get(db);
  if (!pending) {
    pending = Promise.resolve()
      .then(() => db.prepare(`CREATE TABLE IF NOT EXISTS ams_rate_limits (
        bucket_key TEXT NOT NULL,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (bucket_key, window_start)
      )`).run())
      .catch(err => {
        d1Initialized.delete(db);
        throw err;
      });
    d1Initialized.set(db, pending);
  }
  return pending;
}

export class D1RateLimiter {
  #db;

  constructor(db) {
    if (!db || typeof db.prepare !== "function") {
      throw new TypeError("D1 database binding required");
    }
    this.#db = db;
  }

  async check(key, { limit = DEFAULT_API_LIMIT_PER_MIN, windowMs = WINDOW_MS, now = Date.now() } = {}) {
    await ensureD1Table(this.#db);
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const res = await this.#db
      .prepare(`INSERT INTO ams_rate_limits (bucket_key, window_start, count)
        VALUES (?, ?, 1)
        ON CONFLICT(bucket_key, window_start)
        DO UPDATE SET count = count + 1
        RETURNING count`)
      .bind(key, windowStart)
      .all();
    const count = Number(res?.results?.[0]?.count ?? 1);

    // Opportunistically prune stale windows once per minute window per DB binding.
    const lastPruned = d1LastPrunedWindow.get(this.#db) ?? 0;
    if (windowStart > lastPruned) {
      d1LastPrunedWindow.set(this.#db, windowStart);
      try {
        await this.#db
          .prepare("DELETE FROM ams_rate_limits WHERE window_start < ?")
          .bind(windowStart)
          .run();
      } catch {
        // Pruning failure must not affect the rate limit decision.
      }
    }

    return buildResult(count, limit, windowStart, windowMs, now);
  }
}

const defaultMemoryLimiter = new MemoryRateLimiter();

export function resetDefaultRateLimiter() {
  defaultMemoryLimiter.reset();
}

export async function checkRateLimit({
  db = null,
  fallback = defaultMemoryLimiter,
  key,
  limit = DEFAULT_API_LIMIT_PER_MIN,
  windowMs = WINDOW_MS,
  now = Date.now(),
}) {
  if (db && typeof db.prepare === "function") {
    try {
      const limiter = new D1RateLimiter(db);
      return await limiter.check(key, { limit, windowMs, now });
    } catch {
      // Fall back to in-memory counter if D1 is unavailable so protection stays active.
    }
  }
  return fallback.check(key, { limit, windowMs, now });
}
