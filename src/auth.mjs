// Production authentication for Allen Labs Memory Provider.
//
// Two modes controlled by `env.AUTH_JWKS_URL`:
// - Production (AUTH_JWKS_URL set): verifies Bearer JWTs cryptographically
//   against the Allen Labs JWKS endpoint via WebCrypto and extracts the
//   owner ID from the verified `sub` claim. Fails closed on any invalid
//   token, unsupported algorithm, expired claim, or JWKS outage.
// - Local dev (AUTH_JWKS_URL unset): keeps the dev bearer stub where the
//   raw Bearer token is treated as the owner ID. Never use in production.

import {
  PROVIDER_MODES,
  resolveProviderMode,
  InvalidProviderModeError,
} from "./mode.mjs";

const MAX_TOKEN_LENGTH = 8192;
const MAX_OWNER_LENGTH = 256;
const DEFAULT_JWKS_TTL_MS = 5 * 60 * 1000;
const MIN_JWKS_TTL_MS = 10 * 1000;
const MAX_JWKS_TTL_MS = 60 * 60 * 1000;
const DEFAULT_REFRESH_COOLDOWN_MS = 10 * 1000;

// Explicit allowlist of asymmetric JWS algorithms. Symmetric HMAC (HS*)
// and "none" are intentionally excluded to prevent algorithm confusion.
const ALLOWED_ALGS = Object.freeze({
  RS256: { importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, verifyAlg: { name: "RSASSA-PKCS1-v1_5" }, kty: "RSA" },
  RS384: { importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-384" }, verifyAlg: { name: "RSASSA-PKCS1-v1_5" }, kty: "RSA" },
  RS512: { importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-512" }, verifyAlg: { name: "RSASSA-PKCS1-v1_5" }, kty: "RSA" },
  PS256: { importAlg: { name: "RSA-PSS", hash: "SHA-256" }, verifyAlg: { name: "RSA-PSS", saltLength: 32 }, kty: "RSA" },
  PS384: { importAlg: { name: "RSA-PSS", hash: "SHA-384" }, verifyAlg: { name: "RSA-PSS", saltLength: 48 }, kty: "RSA" },
  PS512: { importAlg: { name: "RSA-PSS", hash: "SHA-512" }, verifyAlg: { name: "RSA-PSS", saltLength: 64 }, kty: "RSA" },
  ES256: { importAlg: { name: "ECDSA", namedCurve: "P-256" }, verifyAlg: { name: "ECDSA", hash: "SHA-256" }, kty: "EC", crv: "P-256", sigBytes: 64 },
  ES384: { importAlg: { name: "ECDSA", namedCurve: "P-384" }, verifyAlg: { name: "ECDSA", hash: "SHA-384" }, kty: "EC", crv: "P-384", sigBytes: 96 },
  ES512: { importAlg: { name: "ECDSA", namedCurve: "P-521" }, verifyAlg: { name: "ECDSA", hash: "SHA-512" }, kty: "EC", crv: "P-521", sigBytes: 132 },
  EdDSA: { importAlg: { name: "Ed25519" }, verifyAlg: { name: "Ed25519" }, kty: "OKP", crv: "Ed25519", sigBytes: 64 },
});

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

// Cache JWKS per fetch implementation so production shares one isolate-wide
// cache on globalThis.fetch while tests passing custom fetch mocks stay isolated.
const jwksCachesByFetch = new WeakMap();

export class AuthError extends Error {
  constructor(message, { status = 401, code = "unauthorized" } = {}) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

function getCacheForFetch(fetchImpl) {
  let cache = jwksCachesByFetch.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    jwksCachesByFetch.set(fetchImpl, cache);
  }
  return cache;
}

export function clearJwksCache(fetchImpl = globalThis.fetch) {
  jwksCachesByFetch.get(fetchImpl)?.clear();
}

function base64UrlToBytes(segment) {
  if (typeof segment !== "string" || !segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new AuthError("malformed base64url segment");
  }
  if (segment.length % 4 === 1) {
    throw new AuthError("invalid base64url length");
  }
  const padded = segment
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(segment.length / 4) * 4, "=");
  let binary;
  try {
    binary = atob(padded);
  } catch {
    throw new AuthError("invalid base64url encoding");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJsonSegment(segment) {
  const bytes = base64UrlToBytes(segment);
  let parsed;
  try {
    parsed = JSON.parse(textDecoder.decode(bytes));
  } catch {
    throw new AuthError("invalid JWT JSON segment");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AuthError("JWT segment must be a JSON object");
  }
  return parsed;
}

function parseMaxAgeMs(cacheControl) {
  if (typeof cacheControl !== "string") return DEFAULT_JWKS_TTL_MS;
  if (/\bno-store\b/i.test(cacheControl)) return MIN_JWKS_TTL_MS;
  const match = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl);
  if (!match) return DEFAULT_JWKS_TTL_MS;
  const ms = Number(match[1]) * 1000;
  if (!Number.isFinite(ms)) return DEFAULT_JWKS_TTL_MS;
  return Math.min(MAX_JWKS_TTL_MS, Math.max(MIN_JWKS_TTL_MS, ms));
}

function sanitizePublicJwk(jwk, algSpec) {
  if (!jwk || typeof jwk !== "object" || Array.isArray(jwk)) return null;
  if (jwk.kty !== algSpec.kty) return null;
  if (jwk.use !== undefined && jwk.use !== "sig") return null;
  if (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes("verify"))) {
    return null;
  }
  if (algSpec.kty === "RSA") {
    if (typeof jwk.n !== "string" || typeof jwk.e !== "string") return null;
    return { kty: "RSA", n: jwk.n, e: jwk.e, ext: true, key_ops: ["verify"] };
  }
  if (algSpec.kty === "EC") {
    if (jwk.crv !== algSpec.crv || typeof jwk.x !== "string" || typeof jwk.y !== "string") {
      return null;
    }
    return { kty: "EC", crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true, key_ops: ["verify"] };
  }
  if (algSpec.kty === "OKP") {
    if (jwk.crv !== algSpec.crv || typeof jwk.x !== "string") return null;
    return { kty: "OKP", crv: jwk.crv, x: jwk.x, ext: true, key_ops: ["verify"] };
  }
  return null;
}

function validateJwksUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AuthError("invalid AUTH_JWKS_URL", { status: 503, code: "auth_unavailable" });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new AuthError("AUTH_JWKS_URL must use http or https", { status: 503, code: "auth_unavailable" });
  }
  return parsed.toString();
}

async function fetchJwksEntry(jwksUrl, fetchImpl, now) {
  let res;
  try {
    res = await fetchImpl(jwksUrl, {
      method: "GET",
      headers: { accept: "application/json" },
    });
  } catch {
    throw new AuthError("JWKS endpoint unreachable", { status: 503, code: "auth_unavailable" });
  }
  if (!res || !res.ok) {
    throw new AuthError(`JWKS endpoint returned HTTP ${res?.status ?? "error"}`, {
      status: 503,
      code: "auth_unavailable",
    });
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw new AuthError("JWKS endpoint returned invalid JSON", {
      status: 503,
      code: "auth_unavailable",
    });
  }
  if (!body || typeof body !== "object" || !Array.isArray(body.keys)) {
    throw new AuthError("JWKS response missing keys array", {
      status: 503,
      code: "auth_unavailable",
    });
  }
  const cacheControl = typeof res.headers?.get === "function"
    ? res.headers.get("cache-control")
    : null;
  const ttlMs = parseMaxAgeMs(cacheControl);
  return {
    keys: body.keys,
    fetchedAt: now,
    expiresAt: now + ttlMs,
    cryptoKeys: new Map(),
  };
}

async function getJwksEntry(jwksUrl, fetchImpl, now, { forceRefresh = false, cooldownMs = DEFAULT_REFRESH_COOLDOWN_MS } = {}) {
  const cache = getCacheForFetch(fetchImpl);
  const cached = cache.get(jwksUrl);
  if (cached) {
    if (!forceRefresh && cached.expiresAt > now) return cached;
    if (forceRefresh && now - cached.fetchedAt < cooldownMs) return cached;
  }
  const fresh = await fetchJwksEntry(jwksUrl, fetchImpl, now);
  cache.set(jwksUrl, fresh);
  return fresh;
}

function candidateJwks(entry, header, algSpec) {
  const candidates = [];
  for (let i = 0; i < entry.keys.length; i++) {
    const jwk = entry.keys[i];
    if (!jwk || typeof jwk !== "object") continue;
    if (header.kid !== undefined && jwk.kid !== header.kid) continue;
    if (jwk.alg !== undefined && jwk.alg !== header.alg) continue;
    const pub = sanitizePublicJwk(jwk, algSpec);
    if (!pub) continue;
    candidates.push({ cacheKey: `${i}:${header.alg}`, pub });
  }
  return candidates;
}

async function importCachedKey(entry, cacheKey, pub, algSpec) {
  let promise = entry.cryptoKeys.get(cacheKey);
  if (!promise) {
    promise = globalThis.crypto.subtle.importKey(
      "jwk",
      pub,
      algSpec.importAlg,
      false,
      ["verify"],
    ).catch(() => null);
    entry.cryptoKeys.set(cacheKey, promise);
  }
  return promise;
}

function validateClaims(payload, { issuer, audience, nowSec, clockSkewSeconds }) {
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    throw new AuthError("JWT exp claim required");
  }
  if (nowSec >= payload.exp + clockSkewSeconds) {
    throw new AuthError("JWT expired");
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf)) {
      throw new AuthError("invalid JWT nbf claim");
    }
    if (nowSec + clockSkewSeconds < payload.nbf) {
      throw new AuthError("JWT not yet valid");
    }
  }
  if (payload.iat !== undefined && (typeof payload.iat !== "number" || !Number.isFinite(payload.iat))) {
    throw new AuthError("invalid JWT iat claim");
  }
  if (issuer) {
    if (payload.iss !== issuer) throw new AuthError("JWT issuer mismatch");
  }
  if (audience) {
    const aud = payload.aud;
    const matches = typeof aud === "string"
      ? aud === audience
      : Array.isArray(aud) && aud.includes(audience);
    if (!matches) throw new AuthError("JWT audience mismatch");
  }
  const sub = payload.sub;
  if (typeof sub !== "string" || !sub || sub !== sub.trim() ||
      sub.length > MAX_OWNER_LENGTH || /[\x00-\x1f\x7f]/.test(sub)) {
    throw new AuthError("JWT sub claim required");
  }
  return sub;
}

function audienceTargetsMode(audience, mode) {
  const lower = audience.toLowerCase();
  if (
    lower === mode ||
    lower.endsWith(`:${mode}`) ||
    lower.endsWith(`/${mode}`) ||
    lower.endsWith(`-${mode}`) ||
    lower.endsWith(`_${mode}`)
  ) {
    return true;
  }
  try {
    const parsed = new URL(audience);
    if (parsed.hostname.toLowerCase().startsWith(`${mode}.`)) {
      return true;
    }
  } catch {
    // Not a URL.
  }
  return false;
}

// Resolves the expected JWT `aud` claim from `env.AUTH_AUDIENCE` and
// `env.PROVIDER_MODE`. When a provider mode ("sealed" | "connected") is
// active, the mode is always bound into the expected audience so tokens
// minted for one mode cannot be replayed against the other:
// - AUTH_AUDIENCE="ams-memory-provider" + PROVIDER_MODE="sealed"
//     -> "ams-memory-provider:sealed"
// - AUTH_AUDIENCE="ams-memory-provider:sealed" + PROVIDER_MODE="sealed"
//     -> "ams-memory-provider:sealed"
// - AUTH_AUDIENCE="https://sealed.itnory.allenlabs.org" + PROVIDER_MODE="sealed"
//     -> "https://sealed.itnory.allenlabs.org"
// - AUTH_AUDIENCE unset + PROVIDER_MODE="sealed"
//     -> "itnory:sealed"
// - AUTH_AUDIENCE targeting the opposite mode -> fails closed (503).
export function resolveExpectedAudience(env = {}, mode = undefined) {
  const resolvedMode = mode === undefined
    ? resolveProviderMode(env)
    : resolveProviderMode(mode);
  const rawAud = typeof env?.AUTH_AUDIENCE === "string"
    ? env.AUTH_AUDIENCE.trim()
    : "";
  if (!resolvedMode) {
    return rawAud || null;
  }
  const conflictingModes = PROVIDER_MODES.filter(m => m !== resolvedMode);
  if (!rawAud) {
    return `itnory:${resolvedMode}`;
  }
  if (conflictingModes.some(other => audienceTargetsMode(rawAud, other))) {
    throw new AuthError(
      `AUTH_AUDIENCE conflicts with PROVIDER_MODE=${resolvedMode}`,
      { status: 503, code: "auth_misconfigured" },
    );
  }
  if (audienceTargetsMode(rawAud, resolvedMode)) {
    return rawAud;
  }
  return `${rawAud}:${resolvedMode}`;
}

export async function verifyJwt(token, {
  jwksUrl,
  issuer = null,
  audience = null,
  providerMode = null,
  fetch: fetchImpl = globalThis.fetch,
  now = Date.now(),
  clockSkewSeconds = 0,
  refreshCooldownMs = DEFAULT_REFRESH_COOLDOWN_MS,
} = {}) {
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) {
    throw new AuthError("invalid JWT token");
  }
  const parts = token.split(".");
  if (parts.length !== 3) throw new AuthError("malformed JWT structure");
  const [headerB64, payloadB64, sigB64] = parts;

  const header = decodeJsonSegment(headerB64);
  if (header.crit !== undefined && (!Array.isArray(header.crit) || header.crit.length > 0)) {
    throw new AuthError("unsupported JWT crit header");
  }
  if (typeof header.alg !== "string" || !Object.hasOwn(ALLOWED_ALGS, header.alg)) {
    throw new AuthError("unsupported JWT algorithm");
  }
  if (header.kid !== undefined && (typeof header.kid !== "string" || !header.kid)) {
    throw new AuthError("invalid JWT kid header");
  }
  const algSpec = ALLOWED_ALGS[header.alg];

  const expectedAudience = providerMode
    ? resolveExpectedAudience({ AUTH_AUDIENCE: audience ?? "" }, providerMode)
    : (audience || null);

  const payload = decodeJsonSegment(payloadB64);
  const owner = validateClaims(payload, {
    issuer: issuer || null,
    audience: expectedAudience,
    nowSec: now / 1000,
    clockSkewSeconds,
  });

  const signature = base64UrlToBytes(sigB64);
  if (algSpec.sigBytes !== undefined && signature.byteLength !== algSpec.sigBytes) {
    throw new AuthError("invalid JWT signature length");
  }

  const normalizedUrl = validateJwksUrl(jwksUrl);
  const signingInput = textEncoder.encode(`${headerB64}.${payloadB64}`);

  const tryVerify = async (entry) => {
    const candidates = candidateJwks(entry, header, algSpec);
    for (const { cacheKey, pub } of candidates) {
      const key = await importCachedKey(entry, cacheKey, pub, algSpec);
      if (!key) continue;
      try {
        const valid = await globalThis.crypto.subtle.verify(
          algSpec.verifyAlg,
          key,
          signature,
          signingInput,
        );
        if (valid) return true;
      } catch {
        // Try next matching candidate key if any.
      }
    }
    return false;
  };

  const entry = await getJwksEntry(normalizedUrl, fetchImpl, now, {
    cooldownMs: refreshCooldownMs,
  });
  if (await tryVerify(entry)) {
    return { owner, claims: payload, header };
  }

  // Handle JWKS key rotation: if kid was not found in the cached key set,
  // refresh once (bounded by refreshCooldownMs) and retry verification.
  const hadKidMatch = header.kid !== undefined &&
    entry.keys.some(k => k && typeof k === "object" && k.kid === header.kid);
  if (header.kid !== undefined && !hadKidMatch) {
    const refreshed = await getJwksEntry(normalizedUrl, fetchImpl, now, {
      forceRefresh: true,
      cooldownMs: refreshCooldownMs,
    });
    if (refreshed !== entry && await tryVerify(refreshed)) {
      return { owner, claims: payload, header };
    }
  }

  throw new AuthError("invalid JWT signature");
}

function readAuthorizationHeader(req) {
  if (!req?.headers) return "";
  if (typeof req.headers.get === "function") {
    return req.headers.get("authorization") ?? "";
  }
  return req.headers.authorization ?? req.headers.Authorization ?? "";
}

export function extractBearerToken(req) {
  const header = readAuthorizationHeader(req);
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const token = match[1].trim();
  if (!token || /[\x00-\x1f\x7f]/.test(token)) return null;
  return token;
}

// Authenticates an incoming Request (Fetch API or Node IncomingMessage).
// Returns:
//   { ok: true, owner, mode: "jwt" | "dev", claims? }
//   { ok: false, status: 401 | 503, error: string }
export async function authenticateRequest(req, env = {}, options = {}) {
  let providerMode;
  try {
    providerMode = options.providerMode !== undefined
      ? resolveProviderMode(options.providerMode)
      : resolveProviderMode(env);
  } catch (err) {
    if (err instanceof InvalidProviderModeError) {
      return { ok: false, status: 503, error: "auth unavailable" };
    }
    throw err;
  }

  const jwksUrl = typeof env?.AUTH_JWKS_URL === "string"
    ? env.AUTH_JWKS_URL.trim()
    : "";
  const token = extractBearerToken(req);

  if (!jwksUrl) {
    // Dev bearer mode (local development ONLY): token is the owner id.
    if (!token || token.length > MAX_OWNER_LENGTH) {
      return { ok: false, status: 401, error: "unauthorized" };
    }
    return { ok: true, owner: token, mode: "dev" };
  }

  if (!token) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  const fetchImpl = options.fetch ?? (typeof env?.fetch === "function" ? env.fetch : globalThis.fetch);
  const issuer = typeof env?.AUTH_ISSUER === "string" ? env.AUTH_ISSUER.trim() || null : null;
  const skewRaw = env?.AUTH_CLOCK_SKEW_SECONDS;
  const clockSkewSeconds = options.clockSkewSeconds ??
    (skewRaw !== undefined && skewRaw !== "" && Number.isFinite(Number(skewRaw)) && Number(skewRaw) >= 0
      ? Number(skewRaw)
      : 0);

  try {
    const audience = resolveExpectedAudience(env, providerMode);
    const verified = await verifyJwt(token, {
      jwksUrl,
      issuer,
      audience,
      fetch: fetchImpl,
      now: options.now ?? Date.now(),
      clockSkewSeconds,
      refreshCooldownMs: options.refreshCooldownMs ?? DEFAULT_REFRESH_COOLDOWN_MS,
    });
    return { ok: true, owner: verified.owner, mode: "jwt", claims: verified.claims };
  } catch (err) {
    if (err instanceof AuthError && err.status === 503) {
      return { ok: false, status: 503, error: "auth unavailable" };
    }
    return { ok: false, status: 401, error: "unauthorized" };
  }
}
