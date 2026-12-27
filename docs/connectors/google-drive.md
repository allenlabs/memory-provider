# Google Drive Connector — Design

> **Status: design only.** This document describes a planned connector.
> No implementation exists. Nothing here changes the driver contract
> (`src/drivers/interface.mjs`) or the provider.

## 1. Purpose

An optional, per-user connector that replicates a user's AMS state into
**their own Google Drive**, using the Drive `appDataFolder`. The goal is a
user-owned ledger: a copy of the user's (encrypted) memory data that the
user possesses, inside an account they control.

- The provider-operated **AMS DB is canonical** (any driver: D1,
  PostgreSQL, SQLite, memory). All writes go through the provider API
  first, so profile enforcement, limits, and grant checks always apply.
- The Drive copy is a **user-owned replica**. It is never authoritative
  and never merged back automatically.

Non-goals:

- Not a storage driver. The driver contract is unchanged.
- Not a backup/restore product. Restore is explicit import only (§6).
- No plaintext, no keys, no Assist data, ever (§4).

## 2. Why `appDataFolder`

The `appDataFolder` is a special hidden folder, created per app per user
on first write (`parents: ["appDataFolder"]`):

- **App-private.** Only the app that created it can access it; contents
  are hidden from the user and from other Drive apps. This keeps the
  conflict surface small — the user cannot accidentally edit replica
  files in the Drive UI.
- **Deleted on uninstall.** Disconnecting the app from Drive deletes the
  folder; users can also delete it manually. The canonical AMS DB is
  unaffected, but the replica can disappear (§8).
- **Platform constraints.** Files inside cannot be shared, cannot be
  moved between spaces, and cannot be trashed — deletion is permanent
  (`files.delete` only, no undo window on the replica).
- **No separate allowance.** The folder has no quota of its own; it
  consumes the user's Google Account storage (free tier: 15 GB shared
  across Gmail, Drive, and Photos).

## 3. OAuth scope: `drive.appdata` (minimal privilege)

Request exactly one scope:

```
https://www.googleapis.com/auth/drive.appdata
```

- Google classifies `drive.appdata` as a **non-sensitive** scope ("view
  and manage the app's own configuration data"). It requires only basic
  OAuth app verification — no restricted-scope security assessment.
- It grants access **only** to this app's own `appDataFolder`. The
  user's visible Drive files are unreachable with this scope.

Explicitly rejected scopes:

| Scope | Why rejected |
| --- | --- |
| `drive.file` | Touches user-visible files; unnecessary here |
| `drive`, `drive.readonly` | Restricted; wide access to all user files |
| `drive.metadata` | Restricted; wide metadata access |

Token custody: refresh tokens encrypted at rest (or held client-side if
the connector runs on the user's device), access tokens short-lived,
tokens never logged. Revocation stops sync but leaves the replica in the
user's Drive. The consent screen must describe the replica accurately.
Re-verify Google's scope classification at implementation time; it is
Google-controlled and can change.

## 4. Sealed ciphertext only

- **Only `sealed`-profile records are replicated.** Ciphertext payloads
  are copied as-is; the connector never sees keys — zero-knowledge is
  preserved end to end.
- **Plaintext is forbidden.** `content` must be `null` on every
  replicated record. Assist-profile records and Share-profile records
  are excluded from the replica. (Share ciphertext is a possible future
  extension; this design is Sealed-only.)
- **Enforcement in depth:** the provider already rejects plaintext on
  sealed/share profiles (`src/store.mjs`); the connector additionally
  filters any record with non-null `content` before upload. A plaintext
  leak to Drive is a critical vulnerability per `SECURITY.md`.
- **Envelope metadata is replicated unencrypted** — `id`, `owner`,
  `profile`, `status`, `provenance`, `derived_from`, `supersedes`,
  `created_at`. Same warning as `docs/privacy.md` §2.3: do not place
  sensitive personal data in unencrypted `provenance` fields.
- **Grants and exposures bundles carry structural metadata only**
  (grant kind/grantee/scope/expiry/revocation; exposure kind, record_id,
  grantee, timestamp). No memory plaintext by construction. Grantee
  identifiers and access patterns are still personal metadata: minimize
  them and list Google as a sub-processor for the replica in the privacy
  policy.

## 5. File layout

```
appDataFolder/
└── ams/
    ├── manifest.json        # format version, spec_version, owner pseudonym, created_at
    ├── state.json           # mutable sync head: last replicated sequence per family
    ├── records/
    │   ├── 00000001.json    # append-only, sequenced bundles
    │   ├── 00000002.json
    │   └── ...
    ├── grants/
    │   └── 00000001.json
    └── exposures/
        └── 00000001.json
```

- **Bundle format:** one JSON object per file —
  `{ spec_version: "0.1", family, sequence, created_at, entries: [...] }`
  where each entry is the exact AMS row JSON (the same shape as the
  `data` column and the `GET /export` bundle entries).
- **Append-only, immutable.** New state goes into new sequenced bundle
  files; existing bundles are never rewritten. Sequenced names make
  ordering explicit and avoid read-modify-write races on a single file.
- **`state.json` is the only mutable file**, written last after bundle
  uploads succeed. A crash mid-sync leaves orphan bundles, which are
  harmless and ignored (or cleaned up) on the next sync.
- **Batching.** Bundles flush on an entry-count/byte threshold or a time
  window, to stay within Drive API per-user rate quotas (§7).
- **Tombstones.** `forget()` replicates as a tombstone entry
  (`status: "forgotten"`, `ciphertext`/`content` null) in the next
  records bundle, mirroring `export` `loss_report` semantics. Revoked
  grants replicate as `revoked: true` — negative entries take precedence,
  as in `importAll`.
- **Erasure requires compaction.** Because bundles are append-only,
  forgotten ciphertext persists in older bundle files until a compaction
  pass rewrites each family's live entries into fresh bundles and
  permanently deletes the superseded files. Until compaction runs,
  "forget" is not fully propagated to the replica — the compaction
  cadence/SLA is an open operations question (§10) and must be
  documented for users.

## 6. Synchronization and conflict policy

- **Canonical: AMS DB.** All writes go through the provider API first.
  Primary replication is **one-way: AMS DB → Drive**. The connector
  never treats Drive as an input for normal operations.
- **Conflict rule: AMS DB always wins.** Drive is never merged
  automatically. If divergence is detected (manifest/state mismatch,
  missing bundles, checksum mismatch), the connector repairs the replica
  from the canonical DB and logs a conflict event. Divergence sources
  are limited because only this app can write the folder: partial syncs,
  manual deletion via Drive settings, or account-level events.
- **No last-writer-wins between stores** — only one store is writable in
  the primary path. Replica order is defined by bundle sequence plus
  entry `created_at`.
- **Restore is explicit and user-initiated**, using existing
  `POST /import` semantics: existing IDs are never overwritten, imported
  grants start inactive, and `loss_report` lists skips. A fresh provider
  cannot infer deletions or revocations made after the replica was
  written — same caveat as the README export/restore section.
- **Deletion propagation:** forget in the canonical DB → tombstone
  bundle → compaction purges ciphertext from the replica (§5).
- **Failure modes:** user Drive quota exhausted or API throttling →
  sync pauses with exponential backoff and surfaces status; the
  canonical service is unaffected. OAuth revocation → sync stops until
  re-consent; the replica remains in the user's Drive.

## 7. Cost structure

- **Storage: user's quota, not ours.** The replica consumes the user's
  own Google Account storage. The operator stores zero replica bytes —
  no operator storage cost and no operator storage egress for the
  replica. Ciphertext encoding overhead (e.g. ~33% for base64) and JSON
  bundle overhead count against the *user's* quota. Provider limits
  (`maxRecordBytes` 256 KiB, `maxRecordsPerUser` 10000) bound the worst
  case per user.
- **API quota.** The Drive API enforces per-user rate limits (queries
  per minute per user) and per-project limits, plus daily upload
  bandwidth caps. Sync must batch (§5) and back off on
  `403 rateLimitExceeded`. Current numbers live on Google's Drive API
  quotas page — they change; do not hardcode them.
- **Operator costs that remain:** the canonical AMS DB, API compute
  (e.g. Cloudflare Workers), and sync-worker egress bandwidth.
  "No operator storage cost" applies to the replica only.
- **Sub-processor:** Google processes the replica (ciphertext +
  metadata) on the operator's behalf; list it in the privacy policy.

## 8. Limitations

- **Google account suspension or termination.** The connector loses
  access to the replica for the duration; the user cannot reach their
  Drive copy. The canonical AMS DB is unaffected, so the service
  continues — but the user-owned ledger is unavailable, and account
  deletion destroys the replica permanently.
- **Plaintext forbidden.** No Assist content, no Share records, no keys,
  ever (§4). Violation is a critical vulnerability.
- **The replica is invisible.** Users cannot inspect, edit, or export
  `appDataFolder` files through the Drive UI; portability depends on the
  provider's export API (`GET /export`), not on Drive.
- **Uninstall deletes.** Disconnecting the app from Drive deletes the
  folder. Users must export before disconnecting if they want to keep a
  copy.
- **No trash.** Deletions inside `appDataFolder` are permanent
  immediately; there is no undo window on the replica.
- **Quota dependence.** A full Drive blocks replication
  (`storageQuotaExceeded`); sync degrades until the user frees space.
- **Metadata exposure.** Envelope metadata, grant grantees, and exposure
  events are visible to Google in plaintext; ciphertext content is not.
- **Google-controlled behavior.** Scope classification, quotas, and
  `appDataFolder` semantics can change; re-verify at implementation time.

## 9. Security notes

- Minimal scope (`drive.appdata`, non-sensitive): no access to the
  user's other files; no sharing of replica files is possible
  (platform-enforced).
- Refresh tokens encrypted at rest; access tokens short-lived; tokens
  never logged.
- TLS in transit; Google encrypts at rest; payloads are additionally
  client-encrypted — operator and Google both see only ciphertext.
- No keys anywhere in the connector path.

## 10. Open questions

- Compaction cadence and the erasure SLA for forgotten ciphertext
  remaining in old bundles (§5).
- Alternative layout considered: one file per record (surgical deletes,
  no compaction) vs. sequenced bundles (fewer API calls). Bundles are
  chosen here to reduce API quota pressure; revisit if erasure latency
  dominates.
- Whether Share-profile ciphertext may ever be replicated (out of scope
  for this design).
- Google OAuth verification lead time before public launch (basic
  verification for a non-sensitive scope).
- Replica health monitoring: sync lag, conflict/repair rates, quota
  failures.

## References

- [README](../README.md) — profiles, export/restore semantics
- [Privacy Policy (draft)](../privacy.md) — §2.3 envelope metadata
- [Security Policy](../../SECURITY.md) — plaintext leakage is critical
- Google Drive API: *Store application-specific data* (appDataFolder)
  and *Choose Google Drive API scopes* (scope sensitivity)
