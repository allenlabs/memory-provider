// Provider mode segregation helpers for Allen Labs Memory Provider.
//
// Controlled by `env.PROVIDER_MODE`:
// - "sealed": accepts Sealed profile operations only. Connected operations
//   (Share, Assist, grants, server-side search, connector plaintext) are
//   rejected with HTTP 403 directing the caller to the Connected provider URL.
// - "connected": accepts Connected profile operations (Share, Assist, grants,
//   server-side search, connector plaintext) only. Sealed operations are
//   rejected with HTTP 403 directing the caller to the Sealed provider URL.
// - "portal": main entry portal for Sealed/Connected mode selection and
//   waitlist signup only. All data API operations are rejected with HTTP 403
//   and mode-selection guidance pointing to the Sealed and Connected URLs.
// - unset / empty: unified mode (all profiles allowed, for local dev/tests).
// - any other value: fails closed with InvalidProviderModeError.

export const PROVIDER_MODES = Object.freeze(["sealed", "connected", "portal"]);

export const DEFAULT_MODE_URLS = Object.freeze({
  portal: "https://itnory.allenlabs.org",
  sealed: "https://sealed.itnory.allenlabs.org",
  connected: "https://connected.itnory.allenlabs.org",
});

const DATA_API_RESOURCES = new Set([
  "records",
  "search",
  "grants",
  "import",
  "export",
  "explain",
]);

export class InvalidProviderModeError extends Error {
  constructor(rawValue) {
    super(
      `invalid PROVIDER_MODE: ${JSON.stringify(rawValue)} ` +
      `(expected "sealed", "connected", or "portal")`,
    );
    this.name = "InvalidProviderModeError";
    this.status = 500;
    this.code = "invalid_provider_mode";
  }
}

export class ProviderModeError extends Error {
  constructor({
    providerMode,
    requiredMode = null,
    redirectUrl = null,
    portalUrl = null,
    modes = null,
    code = "provider_mode_mismatch",
    operation = "operation",
    message = null,
  }) {
    super(
      message ?? (
        providerMode === "portal"
          ? `${operation} is not available in portal mode; choose a provider mode first: ` +
            `Sealed (${modes?.sealed?.url}) or Connected (${modes?.connected?.url})`
          : `${operation} is not allowed in ${providerMode} provider mode; ` +
            `use the ${requiredMode} provider at ${redirectUrl}`
      ),
    );
    this.name = "ProviderModeError";
    this.status = 403;
    this.code = code;
    this.providerMode = providerMode;
    this.requiredMode = requiredMode;
    this.redirectUrl = redirectUrl;
    this.portalUrl = portalUrl;
    this.modes = modes;
  }

  toJSON() {
    const body = {
      error: this.message,
      code: this.code,
      provider_mode: this.providerMode,
    };
    if (this.requiredMode) body.required_mode = this.requiredMode;
    if (this.redirectUrl) body.redirect_url = this.redirectUrl;
    if (this.portalUrl) body.portal_url = this.portalUrl;
    if (this.modes) body.modes = this.modes;
    return body;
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
  if (normalized === "sealed" || normalized === "connected" || normalized === "portal") {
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
  if (targetMode === "portal") {
    return sanitizeHttpUrl(env?.PORTAL_PROVIDER_URL ?? env?.PORTAL_URL, DEFAULT_MODE_URLS.portal);
  }
  return null;
}

export function isDataApiPath(pathname) {
  if (typeof pathname !== "string" || !pathname) return false;
  if (pathname.startsWith("/api/sync/") || pathname.startsWith("/api/connect/")) {
    return true;
  }
  const [, resource] = pathname.split("/");
  return DATA_API_RESOURCES.has(resource);
}

export function createPortalModeError(operation = "data API", env = {}) {
  const sealedUrl = providerModeUrl("sealed", env);
  const connectedUrl = providerModeUrl("connected", env);
  const portalUrl = providerModeUrl("portal", env);
  return new ProviderModeError({
    providerMode: "portal",
    portalUrl,
    code: "portal_mode_required",
    operation,
    modes: {
      sealed: {
        url: sealedUrl,
        description: "Ciphertext-only Sealed profile; operator-blind storage.",
      },
      connected: {
        url: connectedUrl,
        description: "Share, Assist, grants, search, and connector plaintext under explicit grant.",
      },
    },
  });
}

export function assertNotPortalMode(mode, operation = "data API", env = {}) {
  if (mode === "portal") {
    throw createPortalModeError(operation, env);
  }
}

export function requiredModeForProfile(profile) {
  if (profile === "sealed") return "sealed";
  if (profile === "share" || profile === "assist") return "connected";
  return null;
}

export function assertModeAllowsOperation(mode, requiredMode, operation, env = {}) {
  if (mode === "portal") {
    throw createPortalModeError(operation, env);
  }
  if (!mode || !requiredMode || mode === requiredMode) return;
  throw new ProviderModeError({
    providerMode: mode,
    requiredMode,
    redirectUrl: providerModeUrl(requiredMode, env),
    operation,
  });
}

export function assertModeAllowsProfile(mode, profile, env = {}, operation = `${profile} profile operation`) {
  if (mode === "portal") {
    throw createPortalModeError(operation, env);
  }
  const required = requiredModeForProfile(profile);
  if (!required) return;
  assertModeAllowsOperation(mode, required, operation, env);
}
