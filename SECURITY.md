# Security Policy

Report vulnerabilities privately via GitHub Security Advisories on this
repository. Please do not open public issues for security reports.

Scope notes:
- Sealed and Connected-Share records are ciphertext; the provider must
  never receive plaintext or user keys for those profiles. Any path
  that breaks this is a critical vulnerability.
- Assist plaintext handling is grant-bound and exposure-logged.
- Production deployments must set `AUTH_JWKS_URL` so Bearer tokens are
  verified as Allen Labs auth JWTs via JWKS (extracting `sub` as the
  owner ID). Leaving `AUTH_JWKS_URL` unset enables the dev bearer-token
  fallback, which is strictly for local development and tests.
- Per-minute IP + owner rate limiting protects API routes and public
  `/api/connect/*/test` credential-test relays.
- `connector_plaintext` grants require a specific non-wildcard `grantee`
  and explicit scoping (record IDs or time-bounded `"all"`).
