# Itnory Free Beta — Privacy Policy (DRAFT)

> **DRAFT — NOT LEGAL ADVICE**
>
> This document is a **draft** prepared for the Itnory free beta operated
> individually by Allen Lim (Allen Labs). It is **not legal advice**, has not
> yet been reviewed by qualified legal counsel, and may be revised as the beta
> evolves.

- **Service:** Itnory (Free Beta)
- **Operator:** Allen Lim (operating individually as Allen Labs, Free Beta)
- **Hosting Infrastructure:** Cloudflare Workers and Cloudflare D1
- **Status:** Draft
- **Effective Date:** 2026-12-28
- **Privacy Contact:** `privacy@allenlabs.org`
- **Korean Version:** [개인정보 처리방침 (한국어)](./privacy.ko.md)

---

## 1. Overview

Itnory is a hosted memory service built on the open-source [Allen Labs Memory Provider](../README.md) implementing the [Agentic Memory Standard (AMS)](https://github.com/allenlabs/agentic-memory-standard), operated individually by Allen Lim under the name Allen Labs as a free beta.

This Privacy Policy explains what limited information we collect during the Itnory free beta, how our zero-knowledge **AMS-Sealed** envelope-encryption architecture and physical **Sealed/Connected deployment mode segregation** protect your memory records, why we do not store connector tokens on our servers, why we collect waitlist email addresses, how you can export or delete your data, and what rights you have under European Union (GDPR) and Republic of Korea (PIPA) privacy laws.

If you self-host the open-source provider under the AGPL-3.0 license instead of using the hosted Itnory beta, this Privacy Policy does not apply to your self-hosted instance—you act as the sole controller of your own infrastructure and data.

---

## 2. Cryptographic Architecture and Deployment Mode Segregation

Itnory implements the three AMS profiles, with **AMS-Sealed** as the default privacy-preserving profile, and isolates **Sealed** and **Connected** profiles onto physically separate Cloudflare Workers and D1 deployments.

### 2.1 AMS-Sealed (Ciphertext Only & Client-Side Envelope Encryption)
- **Client-side envelope encryption:** Under the **AMS-Sealed** profile, your client encrypts memory content locally before transmitting it to Itnory using **envelope encryption**—each record payload is encrypted with a unique per-record Data Encryption Key (DEK, for example using WebCrypto AES-256-GCM with a unique initialization vector/nonce), and the DEK is wrapped (encrypted) by a client-held Key Encryption Key (KEK / master key) that remains exclusively on your device (such as in your OS keychain or local key vault).
- **Plaintext rejected:** Our provider enforces at the storage layer that Sealed records contain **ciphertext only** and programmatically rejects any request that includes plaintext `content`.
- **Zero-knowledge key custody:** Your KEK and unwrapped DEKs never leave your device or client. Itnory never receives, stores, or has technical access to your encryption keys or Sealed plaintext.
- **Key rotation and consequence of lost keys:** Envelope encryption allows local key rotation (rewrapping DEKs with a new KEK without exposing plaintext to Itnory). Conversely, because Itnory cannot unwrap your DEKs or decrypt Sealed records, we cannot read, index, search, or recover your Sealed plaintext if you lose your client-side keys.

### 2.2 Other AMS Profiles (Connected Deployment Only)
- **AMS-Connected-Share:** Stores ciphertext only, re-encrypted client-side for designated recipients under explicit `DisclosureGrant` records. Itnory remains blind to the underlying plaintext and logs share-read exposure events.
- **AMS-Connected-Assist (Opt-In Only):** Plaintext storage and server-side search are strictly disabled unless you use the Connected deployment and create an explicit, revocable **Assist grant**. When active, plaintext processing is bound to the grant scope and every write/access event is recorded in an exposure log that you can inspect (e.g., via `GET /explain/:id`).

### 2.3 Structural Envelope Metadata Stored Alongside Ciphertext
Even for **AMS-Sealed** records (and distinct from the cryptographic envelope encryption described in Section 2.1), the service stores non-encrypted structural envelope metadata necessary to operate storage, provenance, and deletion:
- Record identifier (`id`), owner account identifier (`owner`), profile name (`sealed`, `share`, or `assist`), record type (e.g., `fact`), provenance metadata (`provenance`), lineage links (`derived_from`, `supersedes`), record status (`active`, `superseded`, or `forgotten`), and creation timestamp (`created_at`).
- **Recommendation:** Do not place sensitive personal data, local file paths, or note titles inside unencrypted `provenance` or structural envelope fields when using the Sealed profile.

### 2.4 Scope of the Sealed Guarantee (External Storage)
The **AMS-Sealed** guarantee means the Itnory Provider cannot read your Sealed content.

It does not extend to external storage services you choose to use. If you send or store memories in an external store such as Notion, EdgeEver, or Obsidian, we cannot make that guarantee for the operator of that store. Putting plaintext into an external store is your explicit choice, and how that store handles your data depends on its own operator and settings.

### 2.5 Deployment Mode Segregation (Separate Sealed and Connected Deployments)
To keep the Sealed trust boundary isolated at the infrastructure layer, Itnory operates separate deployments on Cloudflare Workers and Cloudflare D1 (see [Deployment Mode Segregation](./segregation.md)):
- **Entry Portal (`https://itnory.allenlabs.org`):** Operates in `portal` mode solely for mode selection and waitlist registration; all memory data API endpoints are blocked (`HTTP 403`).
- **Sealed Deployment (`https://sealed.itnory.allenlabs.org`):** Runs a dedicated Cloudflare Worker (`PROVIDER_MODE=sealed`) bound to a dedicated Cloudflare D1 database (`ams-memory-sealed`). It accepts `AMS-Sealed` ciphertext operations (and ciphertext-only connector sync) only and rejects Connected operations (Share, Assist, grants, server-side `/search`, and connector plaintext sync) with `HTTP 403`.
- **Connected Deployment (`https://connected.itnory.allenlabs.org`):** Runs a separate Cloudflare Worker (`PROVIDER_MODE=connected`) bound to a separate Cloudflare D1 database (`ams-memory-connected`) for `AMS-Connected-Share`, grant-scoped `AMS-Connected-Assist`, server-side `/search`, and grant-scoped connector plaintext sync, and rejects Sealed operations with `HTTP 403`.
- **Credential Isolation & Migration:** Each deployment enforces a distinct mode-bound JWT audience (`AUTH_AUDIENCE`), so tokens minted for one mode are rejected by the other (`HTTP 401`). Mode is fixed per deployment; switching between Sealed and Connected is never an in-place server change and requires an explicit client-driven export/import migration (`GET /export` to `POST /import`).

---

## 3. Information We Collect and Purposes of Processing

### 3.1 Waitlist Email Address
When you join the Itnory free beta waitlist, we collect your **email address** (and optional feedback you choose to submit, such as intended use case).

We collect and use your waitlist email **solely** for the following purposes:
1. Managing waitlist queue position and sending free beta invitations and onboarding instructions;
2. Sending essential service, security, and beta program notices (including at least 30 days' advance notice before any transition to paid tiers or termination of the free beta); and
3. Verifying and fulfilling your support, access, export, or deletion requests.

We **do not** sell your waitlist email address, share it with third-party data brokers, or use it for third-party behavioral advertising. You may withdraw from the waitlist and request removal of your email at any time.

### 3.2 Account, Authentication, Connector Tokens, and Operational Data (Beta Users)
Once invited to the free beta, we process:
- **Account & Authentication Identifiers:** Email address, beta invite redemption records, and verified JWT subject identifiers (`sub`) extracted statelessly via JWKS verification to isolate your records by `owner`. We do not store raw Bearer JWTs or user passwords in our databases.
- **External Connector Tokens (Never Stored Server-Side):** When you use external connector credential tests or live sync (such as Notion or EdgeEver), your third-party connector API token (and target `base_url` or `database_id`) is transmitted solely for immediate execution inside that single request. **Connector tokens are never stored in Cloudflare D1 or any server storage, never cached (`Cache-Control: no-store`), never written to server logs, and redacted from error responses.** If you choose to save a connector token for convenience (for example in browser `localStorage` or your local OS keychain), it remains exclusively on your client device.
- **Memory Records & Grants:** Ciphertext payloads (and plaintext only on the Connected deployment under an explicit Assist grant), structural envelope metadata, disclosure/assist grants, metering/usage counters, and exposure logs.
- **Security & Operational Logs:** Standard server request metadata (such as IP address, timestamp, HTTP status code, and fixed-window rate-limiting counters in `ams_rate_limits`) used strictly for abuse prevention, reliability, and security incident response.

We **do not** use your Sealed ciphertext, Share records, or personal beta records to train machine learning or AI models.

---

## 4. Data Sharing and Sub-Processors

We do not sell personal information. We only share limited data with:
- **Infrastructure & Hosting Sub-Processor (Cloudflare, Inc.):** The Itnory Free Beta API, mode-segregated Workers, and D1 databases (`ams-memory-sealed`, `ams-memory-connected`, waitlist/invite tables, and rate-limit counters) are hosted on **Cloudflare Workers** and **Cloudflare D1**, operated by Cloudflare, Inc. under Cloudflare's data protection terms and security controls.
- **Email Delivery:** Waitlist, beta invitation, and privacy/support correspondence are sent via the operator's `allenlabs.org` email infrastructure solely for the purposes described in Section 3.
- **Legal Compliance & Safety:** Where required by valid legal process or to protect the security and integrity of the service. Note that for **AMS-Sealed** records, even if compelled to disclose stored data, we only possess ciphertext and structural envelope metadata—we cannot unwrap DEKs or decrypt Sealed content.

---

## 5. Data Retention

- **Waitlist Emails:** Retained until you are onboarded to the beta, withdraw/request deletion, or the beta waitlist closes (and no longer than 12 months after inactivity without renewed consent).
- **Memory Records:** Retained until you delete individual records or close your beta account.
- **Connector Tokens:** Not retained at all on the server (0 seconds post-request; held in volatile memory only for the duration of the single request).
- **Operational & Security Logs:** Retained for a short rolling window (typically 30 days) unless needed longer to investigate an active security incident.
- **Backups:** Database backups maintained on Cloudflare infrastructure expire automatically on a rolling schedule (up to 30 days).

---

## 6. How to Export or Delete Your Data

You remain in control of your data throughout the free beta:

### 6.1 Self-Service Record Deletion (Cascading Forget)
- You may delete individual records at any time via the API (`DELETE /records/:id`) or MCP tool (`ams_forget`).
- Deletion marks the target record—and any records linked via `derived_from`—as `forgotten` and clears both `ciphertext` and `content` fields in storage.
- For **AMS-Sealed** records, you may also perform immediate **cryptographic erasure** at any time by permanently deleting your local KEK / encryption keys, rendering all corresponding wrapped DEKs and server-side ciphertext permanently unreadable.

### 6.2 Self-Service Data Export
- You may export all non-forgotten records at any time in portable AMS JSON format via `GET /export`.

### 6.3 Requesting Waitlist or Full Account Deletion
To remove your waitlist email address or permanently delete your entire Itnory beta account and associated metadata:
1. Email **`privacy@allenlabs.org`** with the subject line **`Data Deletion Request — Itnory Beta`**.
2. Send the request from the email address registered on the waitlist or your beta account (or include information allowing us to reasonably verify your identity).
3. Specify whether you are requesting waitlist removal, full beta account deletion, or erasure of specific records.

We will confirm receipt and process verified deletion requests promptly—within **30 days** under general standards and within **10 days** for requests governed by Republic of Korea PIPA (unless a lawful exception or extension applies, in which case we will notify you with the reason).

---

## 7. Rights of Users in the European Union / EEA, UK, and Switzerland (GDPR)

If you are located in the European Economic Area (EEA), the United Kingdom, or Switzerland, you have the following rights under the General Data Protection Regulation (GDPR / UK GDPR):

### 7.1 Legal Bases for Processing
We process personal data only when a lawful basis applies:
- **Consent (Art. 6(1)(a)):** Collecting and using your waitlist email address, and any optional Assist grant you explicitly enable on the Connected deployment. You may withdraw consent at any time without affecting the lawfulness of prior processing.
- **Contract / Pre-Contractual Steps (Art. 6(1)(b)):** Providing the hosted Itnory free beta service at your request.
- **Legitimate Interests (Art. 6(1)(f)):** Maintaining service security, enforcing rate limits, preventing abuse, and troubleshooting operational failures, balanced against your rights and freedoms.
- **Legal Obligation (Art. 6(1)(c)):** Complying with applicable laws.

### 7.2 Your GDPR Rights
Subject to applicable conditions under GDPR, you have the right to:
- **Access (Art. 15):** Obtain confirmation of whether we process your personal data and request a copy.
- **Rectification (Art. 16):** Correct inaccurate or incomplete personal data (such as your email address).
- **Erasure / "Right to Be Forgotten" (Art. 17):** Request deletion of your personal data (see Section 6).
- **Restriction of Processing (Art. 18):** Request temporary restriction of processing in certain circumstances.
- **Data Portability (Art. 20):** Receive data you provided in a structured, commonly used, machine-readable format (supported directly via `GET /export`).
- **Objection (Art. 21):** Object to processing based on legitimate interests.
- **Withdraw Consent (Art. 7(3)):** Withdraw consent at any time.
- **Lodge a Complaint (Art. 77):** File a complaint with your local supervisory Data Protection Authority (DPA) in the EEA, the UK ICO, or the Swiss FDPIC.

### 7.3 International Data Transfers
The operator is based in the Republic of Korea (which benefits from an EU adequacy decision under GDPR), and the hosted service runs on Cloudflare Workers and Cloudflare D1 global edge infrastructure operated by Cloudflare, Inc. Where personal data is transferred outside the EEA/UK/Switzerland to countries without an adequacy decision, transfers rely on appropriate safeguards such as the European Commission's Standard Contractual Clauses and Cloudflare's Data Processing Addendum. For **AMS-Sealed** records, client-side envelope encryption occurs on your device prior to transmission.

---

## 8. Rights of Users in the Republic of Korea (PIPA / 개인정보 보호법)

If you are located in the Republic of Korea, your personal information is protected under the **Personal Information Protection Act (PIPA, 개인정보 보호법)** and its Enforcement Decree.

### 8.1 Your PIPA Rights
You (or your legal representative) may exercise the following rights at any time:
- **Right to Access (열람 요구):** Request access to your personal information held by us.
- **Right to Correction or Deletion (정정·삭제 요구):** Request correction of errors or deletion of your personal information (see Section 6).
- **Right to Suspension of Processing (처리정지 요구):** Request suspension of processing of your personal information.
- **Right to Withdraw Consent (동의 철회):** Withdraw consent to collection and use of your waitlist email or beta account at any time.
- **Right to Data Portability / Transmission (전송 요구권):** Export your records directly in machine-readable AMS JSON format (`GET /export`) or request transmission where applicable under PIPA.

### 8.2 Exercising Rights and Response Timeline
You may exercise these rights by emailing our Privacy Officer at **`privacy@allenlabs.org`**. We will respond and take action without undue delay, and within **10 days** of receiving your request in accordance with PIPA (or notify you within that period of any lawful grounds for delay or restriction).

### 8.3 Destruction Procedures and Methods (파기 절차 및 방법)
When the retention period expires or the purpose of processing is achieved (or upon your deletion request), we destroy personal information without delay:
- **Electronic files:** Permanently deleted using technical methods that prevent recovery or reproduction (including clearing `ciphertext` and `content` fields and purging waitlist/account records from active Cloudflare D1 databases).
- **Backups:** Purged automatically upon backup cycle expiration.

### 8.4 Cross-Border Transfer Notice (국외 이전 안내)
In accordance with Article 28-8 of PIPA, personal information is entrusted and transferred overseas to operate the hosted beta infrastructure as follows:
- **Recipient (이전받는 자):** Cloudflare, Inc. (Cloudflare Workers / Cloudflare D1; Privacy Policy: `https://www.cloudflare.com/privacypolicy/`, Contact: `privacyquestions@cloudflare.com`)
- **Destination Countries (이전되는 국가):** United States and global Cloudflare edge/data-center regions where Cloudflare Workers and D1 operate
- **Transfer Timing and Method (이전 일시 및 방법):** Continuously transmitted over TLS-encrypted networks whenever you access the Service, join the waitlist, or store/sync records
- **Items Transferred (이전되는 개인정보 항목):** Waitlist email address, verified account identifier (`sub`), memory records (ciphertext only on the Sealed deployment; ciphertext or grant-scoped Assist plaintext on the Connected deployment), structural envelope metadata, grants/exposure logs, and security/rate-limit request metadata (external connector tokens are never stored)
- **Purpose and Retention Period (이용 목적 및 보유·이용 기간):** Hosting and operating the Itnory Free Beta API and databases; retained in accordance with Section 5 until deletion or retention expiry
- **Right to Refuse (국외 이전 거부 방법 및 효과):** You may refuse cross-border transfer by not joining the hosted beta or by self-hosting the open-source provider locally under AGPL-3.0. Refusal prevents use of the hosted Itnory free beta service.

### 8.5 Privacy Officer & Dispute Resolution Bodies in Korea
- **Chief Privacy Officer (개인정보 보호책임자):** Allen Lim, Individual Operator (Allen Labs) — `privacy@allenlabs.org`
- If you need to report or seek relief regarding a personal information infringement in the Republic of Korea, you may contact:
  - **Personal Information Dispute Mediation Committee (개인정보 분쟁조정위원회):** `www.kopico.go.kr` / `1833-6972`
  - **KISA Personal Information Infringement Report Center (개인정보침해신고센터):** `privacy.kisa.or.kr` / `118`
  - **Personal Information Protection Commission (개인정보보호위원회):** `www.pipc.go.kr`
  - **Supreme Prosecutors' Office Cyber Investigation (대검찰청):** `www.spo.go.kr` / `1301`
  - **National Police Agency Cyber Bureau (경찰청):** `ecrm.police.go.kr` / `182`

---

## 9. Security

We apply technical and organizational safeguards appropriate to an individually operated beta service:
- **Transport Encryption:** TLS encryption in transit for all API, portal, and connector traffic.
- **Client-Side Envelope Encryption:** Per-record DEKs wrapped by client-held KEKs on `AMS-Sealed` records, with strict storage-layer rejection of plaintext on Sealed and Share profiles.
- **Physical Mode Segregation:** Separate Cloudflare Workers, separate Cloudflare D1 databases, and mode-bound JWT audiences (`AUTH_AUDIENCE`) isolating Sealed and Connected deployments.
- **Zero Server-Side Connector Token Storage:** Per-request memory-only handling of external connector tokens with `Cache-Control: no-store` and error redaction.
- **Access & Abuse Controls:** Stateless JWKS JWT verification, per-minute IP and owner rate limiting, scoped `connector_plaintext` grants, and exposure logging for Assist and Share access.

To report a security vulnerability privately, please follow our [Security Policy](../SECURITY.md) and use GitHub Security Advisories rather than opening public issues.

---

## 10. Children's Privacy

The Itnory free beta is not directed to children under the age of 16 (or under the age of 14 in the Republic of Korea, or the applicable age of digital consent in your jurisdiction). We do not knowingly collect personal information from children without verifiable parental consent. If you believe a child has submitted an email address to our waitlist, please contact `privacy@allenlabs.org` so we can delete it promptly.

---

## 11. Changes to This Privacy Policy

Because this is a draft policy for an individually operated free beta, we may update this Privacy Policy as the service evolves or following legal review. For material changes affecting active beta users or waitlist subscribers, we will provide reasonable advance notice via email and update the Effective Date above.

---

## 12. Contact

For privacy inquiries, data export assistance, or deletion requests:
- **Operator:** Allen Lim (Allen Labs — Individual Free Beta Operator)
- **Email:** `privacy@allenlabs.org`
- **Repository:** https://github.com/allenlabs/memory-provider
