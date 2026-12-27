// Strict validation and authorization helpers for connector_plaintext grants.
//
// Invariants:
// - `grantee` is ALWAYS required and must identify a specific connector
//   (wildcards like "*" or "all" are rejected).
// - `scope` must be explicit (never omitted/null): either a non-empty array
//   of specific record IDs, or "all" paired with a future `expires_at` on
//   issuance so broad plaintext grants are always time-bounded.

const CONNECTOR_GRANTEE_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/i;
const MAX_SCOPE_RECORD_IDS = 1000;
const MAX_RECORD_ID_LENGTH = 128;

export function isValidConnectorGrantee(grantee) {
  return typeof grantee === "string" &&
    grantee === grantee.trim() &&
    CONNECTOR_GRANTEE_RE.test(grantee) &&
    grantee.toLowerCase() !== "all";
}

export function validateConnectorPlaintextGrant(
  { grantee, scope, expires_at = null } = {},
  { now = Date.now() } = {},
) {
  if (typeof grantee !== "string" || !grantee.trim()) {
    throw new Error("connector_plaintext grant requires a specific grantee");
  }
  if (!isValidConnectorGrantee(grantee)) {
    throw new Error("connector_plaintext grant requires a valid non-wildcard grantee");
  }

  let normalizedExpiresAt = null;
  if (expires_at !== null && expires_at !== undefined) {
    if (typeof expires_at !== "string") {
      throw new Error("connector_plaintext grant expires_at must be a valid future ISO timestamp");
    }
    const expiresAtMs = Date.parse(expires_at);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) {
      throw new Error("connector_plaintext grant expires_at must be a valid future ISO timestamp");
    }
    normalizedExpiresAt = expires_at;
  }

  if (scope === undefined || scope === null) {
    throw new Error("connector_plaintext grant requires an explicit scope");
  }

  let normalizedScope;
  if (scope === "all") {
    if (!normalizedExpiresAt) {
      throw new Error('connector_plaintext grant with scope "all" requires expires_at');
    }
    normalizedScope = "all";
  } else if (Array.isArray(scope)) {
    if (scope.length === 0 || scope.length > MAX_SCOPE_RECORD_IDS) {
      throw new Error(
        `connector_plaintext grant scope array must contain 1 to ${MAX_SCOPE_RECORD_IDS} record IDs`,
      );
    }
    const deduped = [];
    const seen = new Set();
    for (const rawId of scope) {
      if (typeof rawId !== "string") {
        throw new Error("connector_plaintext grant scope must contain non-empty record ID strings");
      }
      const id = rawId.trim();
      if (!id || id.length > MAX_RECORD_ID_LENGTH || /[\x00-\x1f\x7f]/.test(id)) {
        throw new Error("connector_plaintext grant scope must contain non-empty record ID strings");
      }
      if (!seen.has(id)) {
        seen.add(id);
        deduped.push(id);
      }
    }
    normalizedScope = deduped;
  } else {
    throw new Error(
      'connector_plaintext grant scope must be a non-empty array of record IDs or "all" with expires_at',
    );
  }

  return {
    grantee,
    scope: normalizedScope,
    expires_at: normalizedExpiresAt,
  };
}

export function allowsPlaintext(grant, record, connector, { now = Date.now() } = {}) {
  if (!grant || typeof grant !== "object") return false;
  if (grant.kind !== "connector_plaintext") return false;
  if (grant.revoked || grant.active === false) return false;
  if (!isValidConnectorGrantee(connector)) return false;
  if (!isValidConnectorGrantee(grant.grantee) || grant.grantee !== connector) return false;
  if (grant.owner != null && grant.owner !== record?.owner) return false;
  if (grant.expires_at != null) {
    if (typeof grant.expires_at !== "string") return false;
    const expiresAtMs = Date.parse(grant.expires_at);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return false;
  }
  if (grant.scope === "all") return true;
  if (Array.isArray(grant.scope) && grant.scope.length > 0) {
    return typeof record?.id === "string" && record.id.length > 0 && grant.scope.includes(record.id);
  }
  return false;
}
