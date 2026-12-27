# Itnory Free Beta — Privacy Policy (DRAFT)

> **DRAFT — NOT LEGAL ADVICE**
>
> This document is a pre-launch **draft** prepared for the Itnory free beta.
> It is **not legal advice**, has not yet been finalized by qualified legal
> counsel, and is subject to revision before public launch. Bracketed items
> (such as `[privacy@itnory.example]`) are placeholders that must be completed
> before public sign-up opens.

- **Service:** Itnory (Free Beta)
- **Operator:** Allen Labs (`[Legal Entity Name / Address — update before launch]`)
- **Status:** Pre-Launch Draft
- **Effective Date:** `[Insert Effective Date before launch]`
- **Privacy Contact:** `[privacy@itnory.example]`

---

## 1. Overview

Itnory is a hosted memory service built on the open-source [Allen Labs Memory Provider](../README.md) implementing the [Agentic Memory Standard (AMS)](https://github.com/allenlabs/agentic-memory-standard).

This Privacy Policy explains what limited information we collect during the Itnory free beta, how our zero-knowledge **AMS-Sealed** architecture protects your memory records by storing ciphertext only, why we collect waitlist email addresses, how you can export or delete your data, and what rights you have under European Union (GDPR) and South Korean (PIPA) privacy laws.

If you self-host the open-source provider under the AGPL-3.0 license instead of using the hosted Itnory beta, this Privacy Policy does not apply to your self-hosted instance—you act as the sole controller of your own infrastructure and data.

---

## 2. Cryptographic Architecture: Sealed Stores Ciphertext Only

Itnory supports the three AMS profiles, with **AMS-Sealed** as the default privacy-preserving profile:

### 2.1 AMS-Sealed (Ciphertext Only)
- **Client-side encryption:** Under the **AMS-Sealed** profile, your client encrypts memory content locally (for example, using WebCrypto AES-256-GCM with a unique initialization vector per record) before transmitting it to Itnory.
- **Plaintext rejected:** Our provider enforces at the storage layer that Sealed records contain **ciphertext only** and programmatically rejects any request that includes plaintext `content`.
- **Zero-knowledge key custody:** Your encryption keys never leave your device or client. Itnory never receives, stores, or has technical access to your keys or Sealed plaintext.
- **Consequence of lost keys:** Because Itnory cannot decrypt Sealed records, we cannot read, index, search, or recover your Sealed plaintext if you lose your encryption keys.

### 2.2 Other AMS Profiles (If Enabled During Beta)
- **AMS-Connected-Share:** Stores ciphertext only, re-encrypted client-side for designated recipients under explicit `DisclosureGrant` records. Itnory remains blind to the underlying plaintext and logs share-read exposure events.
- **AMS-Connected-Assist (Opt-In Only):** Plaintext storage and server-side search are strictly disabled unless you create an explicit, revocable **Assist grant**. When active, plaintext processing is bound to the grant scope and every write/access event is recorded in an exposure log that you can inspect (e.g., via `GET /explain/:id`).

### 2.3 Envelope Metadata Stored Alongside Ciphertext
Even for **AMS-Sealed** records, the service stores non-encrypted structural envelope metadata necessary to operate storage, provenance, and deletion:
- Record identifier (`id`), owner account identifier (`owner`), profile name (`sealed`, `share`, or `assist`), record type (e.g., `fact`), provenance metadata (`provenance`), lineage links (`derived_from`, `supersedes`), record status (`active`, `superseded`, or `forgotten`), and creation timestamp (`created_at`).
- **Recommendation:** Do not place sensitive personal data inside unencrypted `provenance` fields when using the Sealed profile.

### 2.4 Scope of the Sealed Guarantee (External Storage)
The **AMS-Sealed** guarantee means the Itnory Provider cannot read your Sealed content.

It does not extend to external storage services you choose to use. If you send or store memories in an external store such as Notion, EdgeEver, or Obsidian, we cannot make that guarantee for the operator of that store. Putting plaintext into an external store is your explicit choice, and how that store handles your data depends on its own operator and settings.

---

## 3. Information We Collect and Purposes of Processing

### 3.1 Waitlist Email Address
When you join the Itnory free beta waitlist, we collect your **email address** (and optional feedback you choose to submit, such as intended use case).

We collect and use your waitlist email **solely** for the following purposes:
1. Managing waitlist queue position and sending free beta invitations and onboarding instructions;
2. Sending essential service, security, and beta program notices (including at least 30 days' advance notice before any transition to paid tiers or termination of the free beta); and
3. Verifying and fulfilling your support, access, export, or deletion requests.

We **do not** sell your waitlist email address, share it with third-party data brokers, or use it for third-party behavioral advertising. You may withdraw from the waitlist and request removal of your email at any time.

### 3.2 Account, Authentication, and Operational Data (Beta Users)
Once invited to the free beta, we process:
- **Account & Authentication Data:** Email address, authentication tokens/identifiers (e.g., JWT subject IDs) used to isolate your records by `owner`.
- **Memory Records & Grants:** Ciphertext payloads (and plaintext only under an explicit Assist grant), envelope metadata, disclosure/assist grants, and exposure logs.
- **Security & Operational Logs:** Standard server request metadata (such as IP address, timestamp, HTTP status code, and rate-limiting counters) used strictly for abuse prevention, reliability, and security incident response.

We **do not** use your Sealed ciphertext, Share records, or personal beta records to train machine learning or AI models.

---

## 4. Data Sharing and Sub-Processors

We do not sell personal information. We only share limited data with:
- **Infrastructure & Hosting Providers (Processors):** Cloud infrastructure providers used to host the API, database, and transactional email delivery (e.g., `[Cloudflare Workers / D1, transactional email provider — list exact sub-processors and regions before launch]`), bound by contractual confidentiality and data protection obligations.
- **Legal Compliance & Safety:** Where required by valid legal process or to protect the security and integrity of the service. Note that for **AMS-Sealed** records, even if compelled to disclose stored data, we only possess ciphertext and envelope metadata—we cannot decrypt Sealed content.

---

## 5. Data Retention

- **Waitlist Emails:** Retained until you are onboarded to the beta, withdraw/request deletion, or the beta waitlist closes (and no longer than `[12 months]` after inactivity without renewed consent).
- **Memory Records:** Retained until you delete individual records or close your beta account.
- **Operational & Security Logs:** Retained for a short rolling window (typically `[30 days]`) unless needed longer to investigate an active security incident.
- **Backups:** Encrypted database backups expire automatically on a rolling schedule (`[up to 30 days]`).

---

## 6. How to Export or Delete Your Data

You remain in control of your data throughout the free beta:

### 6.1 Self-Service Record Deletion (Cascading Forget)
- You may delete individual records at any time via the API (`DELETE /records/:id`) or MCP tool (`ams_forget`).
- Deletion marks the target record—and any records linked via `derived_from`—as `forgotten` and clears both `ciphertext` and `content` fields in storage.
- For **AMS-Sealed** records, you may also perform immediate **cryptographic erasure** at any time by permanently deleting your local encryption keys, rendering all corresponding ciphertext permanently unreadable.

### 6.2 Self-Service Data Export
- You may export all non-forgotten records at any time in portable AMS JSON format via `GET /export`.

### 6.3 Requesting Waitlist or Full Account Deletion
To remove your waitlist email address or permanently delete your entire Itnory beta account and associated metadata:
1. Email **`[privacy@itnory.example]`** with the subject line **`Data Deletion Request — Itnory Beta`**.
2. Send the request from the email address registered on the waitlist or your beta account (or include information allowing us to reasonably verify your identity).
3. Specify whether you are requesting waitlist removal, full beta account deletion, or erasure of specific records.

We will confirm receipt and process verified deletion requests promptly—within **30 days** under general standards and within **10 days** for requests governed by South Korean PIPA (unless a lawful exception or extension applies, in which case we will notify you with the reason).

---

## 7. Rights of Users in the European Union / EEA, UK, and Switzerland (GDPR)

If you are located in the European Economic Area (EEA), the United Kingdom, or Switzerland, you have the following rights under the General Data Protection Regulation (GDPR / UK GDPR):

### 7.1 Legal Bases for Processing
We process personal data only when a lawful basis applies:
- **Consent (Art. 6(1)(a)):** Collecting and using your waitlist email address, and any optional Assist grant you explicitly enable. You may withdraw consent at any time without affecting the lawfulness of prior processing.
- **Contract / Pre-Contractual Steps (Art. 6(1)(b)):** Providing the hosted Itnory free beta service at your request.
- **Legitimate Interests (Art. 6(1)(f)):** Maintaining service security, preventing abuse, and troubleshooting operational failures, balanced against your rights and freedoms.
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
If personal data is transferred outside the EEA/UK/Switzerland to countries without an adequacy decision, we will implement appropriate safeguards (such as the European Commission's Standard Contractual Clauses) and document hosting regions before public launch. For **AMS-Sealed** records, payload encryption occurs on your device prior to transmission.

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
You may exercise these rights by emailing our designated Privacy Officer at **`[privacy@itnory.example]`**. We will respond and take action without undue delay, and within **10 days** of receiving your request in accordance with PIPA (or notify you within that period of any lawful grounds for delay or restriction).

### 8.3 Destruction Procedures and Methods (파기 절차 및 방법)
When the retention period expires or the purpose of processing is achieved (or upon your deletion request), we destroy personal information without delay:
- **Electronic files:** Permanently deleted using technical methods that prevent recovery or reproduction (including clearing `ciphertext` and `content` fields and purging waitlist/account records from active databases).
- **Backups:** Purged automatically upon backup cycle expiration.

### 8.4 Cross-Border Transfer Notice (국외 이전 안내)
Before public launch, this section will specify the exact countries, recipients, transfer dates/methods, items transferred, and retention periods for any overseas cloud infrastructure used to operate Itnory, in accordance with Article 28-8 of PIPA. You may refuse cross-border transfer by choosing not to join the hosted beta (or by self-hosting the open-source provider locally).

### 8.5 Privacy Officer & Dispute Resolution Bodies in Korea
- **Chief Privacy Officer (개인정보 보호책임자):** `[Name / Title — update before launch]`, `[privacy@itnory.example]`
- If you need to report or seek relief regarding a personal information infringement in South Korea, you may contact:
  - **Personal Information Dispute Mediation Committee (개인정보 분쟁조정위원회):** `www.kopico.go.kr` / `1833-6972`
  - **KISA Personal Information Infringement Report Center (개인정보침해신고센터):** `privacy.kisa.or.kr` / `118`
  - **Personal Information Protection Commission (개인정보보호위원회):** `www.pipc.go.kr`
  - **Supreme Prosecutors' Office Cyber Investigation (대검찰청):** `www.spo.go.kr` / `1301`
  - **National Police Agency Cyber Bureau (경찰청):** `ecrm.police.go.kr` / `182`

---

## 9. Security

We apply technical and organizational safeguards appropriate to a beta service, including TLS encryption in transit, strict server-side enforcement rejecting plaintext on Sealed and Share profiles, and exposure logging for Assist and Share access.

To report a security vulnerability privately, please follow our [Security Policy](../SECURITY.md) and use GitHub Security Advisories rather than opening public issues.

---

## 10. Children's Privacy

The Itnory free beta is not directed to children under the age of 16 (or under the age of 14 in the Republic of Korea, or the applicable age of digital consent in your jurisdiction). We do not knowingly collect personal information from children without verifiable parental consent. If you believe a child has submitted an email address to our waitlist, please contact `[privacy@itnory.example]` so we can delete it promptly.

---

## 11. Changes to This Privacy Policy

Because this is a pre-launch draft and beta service, we may update this Privacy Policy as the service evolves or upon review by legal counsel. For material changes affecting active beta users or waitlist subscribers, we will provide reasonable advance notice via email and update the Effective Date above.

---

## 12. Contact

For privacy inquiries, data export assistance, or deletion requests:
- **Email:** `[privacy@itnory.example]`
- **Repository:** https://github.com/allenlabs/memory-provider
