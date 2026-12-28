// Provider mode segregation helpers for Allen Labs Memory Provider.
//
// Controlled by `env.PROVIDER_MODE`:
// - "sealed": accepts Sealed profile operations only. Connected operations
//   (Share, Assist, grants, server-side search, connector plaintext) are
//   rejected with HTTP 403 directing the caller to the Connected provider URL.
// - "connected": accepts Connected profile operations (Share, Assist, grants,
//   server-side search, connector plaintext) only. Sealed operations are
//   rejected with HTTP 403 directing the caller to the Sealed provider URL.
// - unset / empty: unified mode (all profiles allowed, for local dev/tests).
// - any other value: fails closed with InvalidProviderModeError.

export const PROVIDER_MODES = Object.freeze(["sealed", "connected"]);

export const DEFAULT_MODE_URLS = Object.freeze({
  sealed: "https://sealed.itnory.allenlabs.org",
  connected: "https://connected.itnory.allenlabs.org",
});

export class InvalidProviderModeError extends Error {
  constructor(rawValue) {
    super(`invalid PROVIDER_MODE: ${JSON.stringify(rawValue)} (expected "sealed" or "connected")`);
    this.name = "InvalidProviderModeError";
    this.status = 500;
    this.code = "invalid_provider_mode";
  }
}

export class ProviderModeError extends Error {
  constructor({ providerMode, requiredMode, redirectUrl, operation = "operation" }) {
    super(
      `${operation} is not allowed in ${providerMode} provider mode; ` +
      `use the ${requiredMode} provider at ${redirectUrl}`,
    );
    this.name = "ProviderModeError";
    this.status = 403;
    this.code = "provider_mode_mismatch";
    this.providerMode = providerMode;
    this.requiredMode = requiredMode;
    this.redirectUrl = redirectUrl;
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      provider_mode: this.providerMode,
      required_mode: this.requiredMode,
      redirect_url: this.redirectUrl,
    };
  }
}

export function resolveProviderMode(envOrMode = null) {
  const raw = typeof envOrMode === "string"
    ? envOrMode
    : envOrMode?.PROVIDER_MODE;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new InvalidProviderModeError(raw);
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "sealed" || normalized === "connected") {
    return normalized;
  }
  throw new InvalidProviderModeError(raw);
}

export function otherProviderMode(mode) {
  if (mode === "sealed") return "connected";
  if (mode === "connected") return "sealed";
  return null;
}

function sanitizeHttpUrl(raw, fallback) {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin + parsed.pathname.replace(/\/+$/, "");
    }
  } catch {
    // Fall back to default URL on invalid override.
  }
  return fallback;
}

export function providerModeUrl(targetMode, env = {}) {
  if (targetMode === "sealed") {
    return sanitizeHttpUrl(env?.SEALED_PROVIDER_URL, DEFAULT_MODE_URLS.sealed);
  }
  if (targetMode === "connected") {
    return sanitizeHttpUrl(env?.CONNECTED_PROVIDER_URL, DEFAULT_MODE_URLS.connected);
  }
  return null;
}

export function requiredModeForProfile(profile) {
  if (profile === "sealed") return "sealed";
  if (profile === "share" || profile === "assist") return "connected";
  return null;
}

export function assertModeAllowsOperation(mode, requiredMode, operation, env = {}) {
  if (!mode || !requiredMode || mode === requiredMode) return;
  throw new ProviderModeError({
    providerMode: mode,
    requiredMode,
    redirectUrl: providerModeUrl(requiredMode, env),
    operation,
  });
}

export function assertModeAllowsProfile(mode, profile, env = {}, operation = `${profile} profile operation`) {
  const required = requiredModeForProfile(profile);
  if (!required) return;
  assertModeAllowsOperation(mode, required, operation, env);
}
