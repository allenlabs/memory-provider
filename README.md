# Allen Labs Memory Provider

One implementation serving all three AMS profiles:

- **AMS-Sealed** — ciphertext only; the provider never sees plaintext or keys.
- **AMS-Connected-Share** — client re-encryption to chosen recipients
  under DisclosureGrants; the provider stays blind.
- **AMS-Connected-Assist** — plaintext processing only under an explicit
  Assist grant, with exposure logging.

Spec: https://github.com/allenlabs/agentic-memory-standard

Status: early implementation. Not yet deployed for public sign-up.

## Itnory Beta

**Itnory** is the upcoming hosted free beta service built on this
provider, offering AMS-Sealed ciphertext-only storage, waitlist
onboarding, and full data export and deletion.

The Sealed guarantee means the Itnory Provider cannot read your content.
If you choose an external store such as Notion, EdgeEver, or Obsidian,
that guarantee does not cover the operator of that store. Putting
plaintext into an external store is your explicit choice.

Draft legal documents for the free beta (not legal advice; subject to
counsel review before public launch):

- [Privacy Policy (Draft)](docs/privacy.md)
- [Terms of Service (Draft)](docs/terms.md)

## Platform-agnostic architecture

Every component above the storage driver is platform-agnostic. The
driver contract (`src/drivers/interface.mjs`) is the only seam:

- `memory` — in-process, for tests and local agents
- `sqlite` — node:sqlite, same dialect family as D1
- `d1` — Cloudflare D1 Worker binding
- `postgres` — any pg Pool/Client-shaped object

The schema is identical everywhere (`ams_records`, `ams_grants`,
`ams_exposures`, `ams_usage`, `ams_ledger`: indexed envelope columns
plus a JSON `data` column).
Moving a deployment from D1 to PostgreSQL means changing the driver
and copying rows; provider, HTTP API, and MCP adapter do not change.
The same contract test suite runs against all four drivers.

## Export and restore

Save the JSON response from `GET /export` and send it unchanged as the
body of `POST /import` with `Content-Type: application/json`. Use the same
Bearer owner ID on both providers. Protect the file as it includes Assist
plaintext. Keep client decryption keys separately.

The response counts `imported_records` and `imported_grants`. Its
`loss_report` lists skipped IDs and grants restored with `active: false`.
Issue a new grant to authorize access. Existing IDs are never overwritten.
A fresh provider cannot infer deletions or revocations made after a backup
was taken. Use the latest export when migrating.

## Authentication and security controls

### Provider mode segregation (`PROVIDER_MODE`)

Set `PROVIDER_MODE` to `"sealed"` or `"connected"` to segregate Sealed
and Connected deployments (leave unset for unified local development):

- **`PROVIDER_MODE=sealed`**: accepts Sealed profile operations only
  (ciphertext storage, export/import of sealed records, ciphertext-only
  connector sync). Connected operations (Share/Assist records, grants
  including `connector_plaintext`, server-side `/search`, `x-grantee`
  reads, and connector plaintext sync) fail with `403` and direct the
  caller to `https://connected.itnory.allenlabs.org`.
- **`PROVIDER_MODE=connected`**: accepts Connected profile operations
  (Share, Assist, grants, `/search`, connector plaintext sync) only.
  Sealed operations fail with `403` and direct the caller to
  `https://sealed.itnory.allenlabs.org`.
- **Mode-bound JWT audience (`AUTH_AUDIENCE`)**: when `PROVIDER_MODE`
  is set alongside `AUTH_JWKS_URL`, the mode is enforced in JWT `aud`
  verification (e.g., `AUTH_AUDIENCE="ams-memory-provider"` requires
  `aud` to include `"ams-memory-provider:sealed"` or
  `"ams-memory-provider:connected"`, or an already mode-qualified
  audience such as `"https://sealed.itnory.allenlabs.org"`), preventing
  cross-mode token replay.

### Production JWT verification (Allen Labs Auth)

Set `AUTH_JWKS_URL` (Worker env var or `process.env.AUTH_JWKS_URL` in
`src/server.mjs`) to your Allen Labs JWKS endpoint. When configured:

- Every authenticated request must present a signed Bearer JWT verified
  via WebCrypto against the JWKS keys (`RS256/384/512`, `PS256/384/512`,
  `ES256/384/512`, `EdDSA`). Symmetric algorithms and `alg: "none"` are
  rejected.
- The owner ID is extracted from the verified `sub` claim.
- `exp` is required; `nbf`, `AUTH_ISSUER` (`iss`), and `AUTH_AUDIENCE`
  (`aud`) are enforced when present/configured.
- Failures fail closed (`401` on invalid/expired tokens, `503` if the
  JWKS endpoint is unreachable).

> **Local development only (dev bearer fallback):** When `AUTH_JWKS_URL`
> is **not** set, the provider keeps the legacy dev bearer mode where
> `Authorization: Bearer <owner-id>` treats the raw token as the owner
> ID. This mode is strictly for local development and tests — always set
> `AUTH_JWKS_URL` in production deployments.

### Rate limiting

Per-minute fixed-window rate limits are enforced by **IP + owner** (or
IP-only on public routes), using a D1 counter table (`ams_rate_limits`)
when `env.DB` is bound and an in-memory fallback otherwise:

- `RATE_LIMIT_PER_MIN` (default `60`): general API endpoints.
- `RATE_LIMIT_CONNECT_TEST_PER_MIN` (default `30`): stricter protection
  for `/api/connect/*/test` relay routes (public `/api/connect/edgeever/test`
  is always keyed strictly by IP so arbitrary `Authorization` headers
  cannot bypass the relay limit).

Exceeded requests receive `429 Too Many Requests` with `Retry-After` and
`X-RateLimit-*` headers.

### `connector_plaintext` grant scoping

Issuing a `connector_plaintext` grant requires:

- A specific, non-wildcard `grantee` (e.g., `"notion"`, `"edgeever"`,
  `"obsidian"` — missing values, `"*"`, and `"all"` are rejected).
- An explicit `scope`: either a non-empty array of specific record IDs,
  or `"all"` paired with a future `expires_at` ISO timestamp so broad
  plaintext grants are always time-bounded.

## Self-deploy on Cloudflare

`deploy/cloudflare/` contains a Worker entry backed by D1. Create a D1
database, copy `wrangler.toml.example` to `wrangler.toml` with your
database id and `AUTH_JWKS_URL`, and `wrangler deploy`. The schema is
created on first use.

Production deployments run as two separate mode-separated workers — see
[Deployment Mode Segregation](docs/segregation.md) for the rationale, the
migration procedure, and the current enforcement gaps (the `PROVIDER_MODE`
var is advisory only; no code reads it yet):

- [`deploy/cloudflare/wrangler.sealed.toml.example`](deploy/cloudflare/wrangler.sealed.toml.example)
  — Sealed mode (ciphertext only), dedicated D1 database and JWT audience.
- [`deploy/cloudflare/wrangler.connected.toml.example`](deploy/cloudflare/wrangler.connected.toml.example)
  — Connected mode (Share + Assist), its own D1 database and JWT audience.

## License

AGPL-3.0. The AMS specification and agent plugin in the standard
repository are Apache-2.0; this provider implementation is AGPL-3.0 so
hosted derivatives stay open. Self-deployment for your own use is
unaffected.
