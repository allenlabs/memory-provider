export function allowsPlaintext(grant, record, connector) {
  return grant?.kind === "connector_plaintext" &&
    !grant.revoked && grant.active !== false &&
    (grant.owner == null || grant.owner === record.owner) &&
    (grant.grantee == null || grant.grantee === connector) &&
    (grant.expires_at == null || Date.parse(grant.expires_at) > Date.now()) &&
    (grant.scope == null || grant.scope === "all" ||
      (Array.isArray(grant.scope) && grant.scope.includes(record.id)));
}
