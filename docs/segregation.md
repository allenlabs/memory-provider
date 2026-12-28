# Deployment Mode Segregation

The provider implements three AMS profiles (Sealed, Connected-Share,
Connected-Assist) in one codebase. In production these are operated as
**two physically separate deployments**:

| Deployment | Config example | Profiles served | Data stored |
|---|---|---|---|
| Sealed | `deploy/cloudflare/wrangler.sealed.toml.example` | `sealed` | ciphertext only |
| Connected | `deploy/cloudflare/wrangler.connected.toml.example` | `share`, `assist` | ciphertext + Assist plaintext under grant |

The table is the intended operating model, not the current code state:
the shared `worker.mjs` entry serves all profiles on any deployment today.
See "Current limitations" before relying on any row of it.

## Why separate deployments

The Sealed guarantee is "the provider never sees plaintext." That guarantee
is only as strong as the infrastructure it runs on:

- **Blast radius.** If one Worker + one D1 database served both modes, an
  Assist grant on any account would put plaintext through the same isolate,
  the same database, and the same logs that hold Sealed ciphertext. A bug or
  compromise in the Assist path would then be a Sealed-path incident too.
- **Audit scope.** Separate deployments let us assert — and verify — that
  the Sealed deployment's entire request surface never touches plaintext.
  A shared deployment can only make the weaker claim "plaintext requires a
  grant."
- **Credential isolation.** Each deployment sets its own `AUTH_AUDIENCE`
  (`ams-memory-provider-sealed` vs `ams-memory-provider-connected`), so a
  JWT minted for one mode is rejected by the other (audience claim
  mismatch → 401). Both deployments verify signatures against the same
  JWKS, so the audience claim — not the signature — is what separates them.
- **Storage isolation.** Each deployment binds its own D1 database
  (`ams-memory-sealed` vs `ams-memory-connected`). The invariant "the
  Sealed database never contains Assist plaintext rows" is operational,
  not code-enforced: the schema is identical in both databases and
  `store.mjs` accepts `profile: "assist"` writes on any deployment given
  an active Assist grant. Keeping plaintext out of the Sealed database
  depends on the route probes below actually passing.

## Account mode is fixed

Mode is a property of the deployment, not of a request, account, or
record. Today that fixedness comes from three things, in order of
strength:

- **JWT audience (enforced in code).** A user's records live in exactly
  one deployment, determined by which deployment their JWT audience
  targets. `validateClaims` in `src/auth.mjs` rejects tokens whose `aud`
  does not match the deployment's `AUTH_AUDIENCE`. There is no API to
  change a deployment's audience at runtime; it is set in `wrangler.toml`
  `[vars]` and requires a redeploy.
- **Dedicated D1 binding (configuration).** Each mode's config points at
  its own database. Nothing in the schema prevents cross-mode rows; the
  separation holds because the two configs never share a `database_id`.
- **`PROVIDER_MODE` (advisory only — not read by any code yet).** The
  variable records intent in `[vars]`. As of this writing no `.mjs` file
  reads `env.PROVIDER_MODE`, so flipping it and redeploying changes
  nothing at runtime: all routes and profiles keep being served. Treat
  any edit to it as a no-op today, and do not rely on it as a control
  until code gates on it (see "Current limitations").

Because none of these transform existing data, moving a deployment
between modes is never an in-place operation — see the migration procedure
below.

## Switching modes = explicit migration

Moving a user (or a whole deployment) from one mode to the other is a
**data migration**, never a config flip:

1. Client exports from the source deployment: `GET /export` with the
   source-mode Bearer token.
2. Client imports to the destination deployment: `POST /import` with the
   same body and the destination-mode Bearer token.
3. Imported grants come back `active: false`; the user re-issues grants in
   the destination mode. Existing IDs are never overwritten; the import
   response's `loss_report` lists anything skipped.
4. Only after verifying the import does the client delete the source data
   (`DELETE /records/:id` per record; there is no self-service account
   deletion endpoint — full account removal is the manual process in
   [privacy.md](privacy.md) §6.3).

Caveats carried over from the export format: a fresh deployment cannot
infer deletions or revocations made after the backup was taken, so always
migrate from the latest export. Assist plaintext in an export file must be
protected accordingly — importing Assist records into the Connected
deployment is an explicit plaintext-handling event.

## Guaranteeing no Assist code path in the Sealed deployment

Layered controls, outermost first:

1. **Separate Worker and database.** The Sealed deployment runs
   `ams-memory-provider-sealed` with its own D1 binding. Authenticated
   Assist traffic cannot reach it because its JWT audience differs (the
   public EdgeEver test relay is the exception — see probe 4).
2. **Mode pin (advisory).** `PROVIDER_MODE = "sealed"` in `[vars]` records
   the deployment's intent for humans and future tooling. It is not read
   by any code today, so it enforces nothing by itself — the enforcement
   comes from layers 1, 3, and 4.
3. **Bundle verification (pre-deploy).** Build the Sealed bundle and inspect
   it for Assist code paths before every deploy. Wrangler bundles to a
   single file, so grep for route strings and connector symbols, not module
   file names:
   - `npx wrangler deploy --dry-run --outdir dist` then grep the output for
     `NotionConnector`, `EdgeEverConnector`, `/api/sync/`, `/api/connect/`,
     and `connector_plaintext`. Their presence in a Sealed bundle is a
     deploy-blocking finding.
   - Note: the current `worker.mjs` entry imports connector modules
     unconditionally. Until the entry is split (or code gates on
     `PROVIDER_MODE`), this grep is the enforcement mechanism and it
     **will** flag the shared entry — treat that as the known gap this
     process exists to close, not as a passing check.
4. **Route probing (post-deploy).** Acceptance criteria for a verified
   Sealed deployment, probed against the live URL:
   - `POST /records` with `profile: "assist"` must never return 201 —
     with or without an Assist grant. (On the current un-gated entry a
     request carrying a valid grant WOULD succeed; that failure is exactly
     what this probe exists to catch.)
   - `POST /api/sync/notion` and `POST /api/sync/edgeever` must not succeed.
   - `POST /api/connect/notion/test` and `POST /api/connect/edgeever/test`
     must not succeed (the EdgeEver test relay is public by design on the
     shared entry — another finding this probe exists to catch).
   - A Connected-mode JWT must return 401 (audience mismatch).
5. **CI gate (proposed, not yet implemented).** Add a CI step that fails
   if the Sealed wrangler config and the Connected wrangler config ever
   share a `database_id` or `AUTH_AUDIENCE`, and that runs the bundle grep
   above. No such step exists in `.github/workflows/ci.yml` today.

## Current limitations

- `worker.mjs` today mounts all routes and imports all connectors
  regardless of `PROVIDER_MODE`; no code reads the variable, so it is
  advisory until code gates on it. The verification steps above are the
  compensating control, and on the current shared entry they fail by
  design — that failure is the gap to close, not a passing state.
- The CI gate in step 5 is proposed only; `.github/workflows/ci.yml` has
  no mode-segregation check yet.
- The deploy workflow (`.github/workflows/deploy.yml`) still renders the
  single shared `wrangler.toml.example`; per-mode workflow inputs are a
  follow-up. When that lands, its `sed` placeholder substitution must be
  parameterized per mode — the two new examples intentionally use
  distinct placeholder tokens (`<your-sealed-d1-database-id>` vs
  `<your-connected-d1-database-id>`) so a wrong-database paste is
  conspicuous, and the existing single-token `sed` will not match them.
