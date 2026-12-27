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

## Self-deploy on Cloudflare

`deploy/cloudflare/` contains a Worker entry backed by D1. Create a D1
database, copy `wrangler.toml.example` to `wrangler.toml` with your
database id, and `wrangler deploy`. The schema is created on first use.

## License

AGPL-3.0. The AMS specification and agent plugin in the standard
repository are Apache-2.0; this provider implementation is AGPL-3.0 so
hosted derivatives stay open. Self-deployment for your own use is
unaffected.
