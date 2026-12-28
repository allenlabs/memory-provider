# Itnory Free Beta — Terms of Service (DRAFT)

> **DRAFT — NOT LEGAL ADVICE**
>
> This document is a **draft** prepared for the Itnory free beta operated
> individually by Allen Lim (Allen Labs). It is **not legal advice**, has not
> yet been reviewed by qualified legal counsel, and may be revised as the beta
> evolves.

- **Service:** Itnory (Free Beta)
- **Operator:** Allen Lim (operating individually as Allen Labs, Free Beta)
- **Hosting Infrastructure:** Cloudflare Workers and Cloudflare D1
- **Governing Law:** Republic of Korea
- **Status:** Draft
- **Effective Date:** 2026-12-28
- **Contact:** `legal@allenlabs.org`
- **Korean Version:** [이용약관 (한국어)](./terms.ko.md)

---

## 1. Scope and Acceptance

These Terms of Service ("Terms") govern your access to and use of the **Itnory Free Beta** hosted service and waitlist ("Service"), operated individually by Allen Lim under the name **Allen Labs** ("Operator," "we," "us," or "our") on Cloudflare Workers and Cloudflare D1.

By joining the waitlist, accessing the Service, or storing records through Itnory, you agree to these Terms and acknowledge our [Privacy Policy (Draft)](./privacy.md).

**Individual Beta Operation Notice:** During the free beta, Itnory is operated as an individual project by Allen Lim (Allen Labs) rather than an incorporated commercial entity.

**Open-Source Self-Hosting Note:** The underlying memory provider software is released under the **AGPL-3.0** license in [LICENSE](../LICENSE). These Terms apply only to the hosted Itnory beta service operated by us; they do not restrict your rights to self-host, modify, or run your own instance under AGPL-3.0.

---

## 2. Free Beta Program and Deployment Mode Segregation

1. **Free Beta Access:** Itnory is currently provided as an early-stage, individually operated **free beta** for testing, evaluation, and early adoption of the Agentic Memory Standard (AMS).
2. **Waitlist and Invitations:** Access may be rolled out gradually via waitlist invitation. Joining the waitlist does not guarantee immediate access.
3. **Mode-Segregated Deployments (Sealed vs. Connected):** To isolate zero-knowledge ciphertext storage from plaintext-capable features, the hosted Service runs as physically separate Cloudflare Workers and Cloudflare D1 deployments (see [Deployment Mode Segregation](./segregation.md)):
   - **Portal (`https://itnory.allenlabs.org`):** Mode selection and waitlist registration only; data API operations are disabled (`HTTP 403`).
   - **Sealed Deployment (`https://sealed.itnory.allenlabs.org`):** Serves `AMS-Sealed` ciphertext-only operations and ciphertext-only connector sync on a dedicated Worker and D1 database; Connected operations are rejected (`HTTP 403`).
   - **Connected Deployment (`https://connected.itnory.allenlabs.org`):** Serves `AMS-Connected-Share`, grant-scoped `AMS-Connected-Assist`, server-side search, and grant-scoped connector plaintext sync on a separate Worker and D1 database; Sealed operations are rejected (`HTTP 403`).
   - **Mode Switching via Migration Only:** Each deployment enforces a distinct mode-bound JWT audience. Switching between Sealed and Connected requires an explicit client-side export/import migration (`GET /export` → `POST /import`), never an in-place server-side switch.
4. **Evolving Features and Quotas:** During the free beta, we may add, modify, throttle, or remove features, set storage or rate limits, or perform maintenance that temporarily interrupts access.
5. **Feedback:** If you voluntarily share feedback, bug reports, or suggestions regarding the Service, you grant us a non-exclusive, royalty-free right to use that feedback to improve Itnory and the open-source provider without obligation to you.

---

## 3. Your Data: Ownership, Export, and Deletion Rights

### 3.1 You Own Your Data
You retain all right, title, and interest in and to the memory records and data you store in Itnory ("Your Data"). You grant us only the limited technical right to host, transmit, and process Your Data on Cloudflare Workers and Cloudflare D1 as strictly necessary to operate the Service in accordance with the deployment mode and AMS profile you select:
- Under **AMS-Sealed** (Sealed deployment), your client uses **envelope encryption** (per-record Data Encryption Keys wrapped by your client-held Key Encryption Key / master key), and we store ciphertext and structural envelope metadata only—we never receive or access your plaintext or encryption keys.
- Under **AMS-Connected-Share** (Connected deployment), we store recipient-encrypted ciphertext only and never access your plaintext or encryption keys.
- Under **AMS-Connected-Assist** (Connected deployment), plaintext processing occurs only under an active, revocable Assist grant that you explicitly create and is recorded in exposure logs.

We do not sell Your Data and do not use Your Data to train AI models.

### 3.2 Right to Export Data
You have the right to export Your Data at any time during the free beta at no charge:
- All non-forgotten memory records can be exported in the open, machine-readable AMS JSON format (e.g., via `GET /export`).
- Because Itnory implements the open Agentic Memory Standard and open-source provider schema, you can migrate exported data between Sealed and Connected deployments, to a self-hosted deployment, or to another AMS-compatible provider without vendor lock-in.
- **Note for Sealed Records:** Exported Sealed records remain encrypted ciphertext; you must retain your client-side encryption keys (KEK / recovery backup) to unwrap DEKs and decrypt them.

### 3.3 Right to Delete Data
You have the right to delete Your Data at any time:
- **Record Deletion:** You may delete individual records (with provenance-based cascading deletion of derived records) via `DELETE /records/:id` or `ams_forget`.
- **Cryptographic Erasure:** For Sealed records, permanently deleting your client-side KEK / encryption keys immediately renders all stored Sealed ciphertext permanently unreadable.
- **Waitlist or Full Account Deletion:** You may request removal of your waitlist email or permanent deletion of your beta account and associated metadata at any time as described in Section 6 of our [Privacy Policy](./privacy.md).

---

## 4. Pricing and Advance Notice Before Any Paid Transition

1. **No Fees During Free Beta:** Use of the Itnory free beta is currently free of charge, and no payment method is required to join the waitlist or participate in the free beta.
2. **No Automatic Billing:** We will **never** automatically charge you or convert a free beta account into a paid subscription without your explicit opt-in and affirmative payment authorization.
3. **Advance Notice of Paid Transition:** Before introducing paid plans, converting any free beta features to paid tiers, or ending the free beta program, we will give you at least **30 days' advance written notice** via the email address associated with your waitlist or beta account (and via a prominent notice in the Service/repository).
4. **Exit Without Lock-In:** During the notice period prior to any paid transition or beta wind-down, you will retain full ability to **export Your Data** (`GET /export`) and/or **delete your account** at no cost if you choose not to subscribe to a paid plan.

---

## 5. Client-Side Key and Connector Token Responsibility

1. **Client-Side Envelope Encryption Keys:** For **AMS-Sealed** (and **AMS-Connected-Share**) records, envelope encryption (per-record DEK generation/wrapping and KEK/master key custody) occurs solely on your client or device. You are solely responsible for backing up and safeguarding your encryption keys and recovery material. We do not have access to your keys and **cannot unwrap DEKs, decrypt, recover, or restore** Sealed records if your keys are lost, corrupted, or compromised.
2. **External Connector Tokens (Never Stored on Server):** Third-party connector credentials (such as Notion or EdgeEver API tokens) submitted for connection tests or live sync are **never stored, persisted, or logged on Itnory's servers**. They are used solely within the single request and discarded immediately afterward. If you opt to store a connector token in your browser (`localStorage`) or local OS keychain, you are solely responsible for securing, rotating, and revoking that token with the external provider.
3. **External Storage Providers:** If you explicitly choose to sync records to external services such as Notion, EdgeEver, or Obsidian, those services are governed by their own terms and privacy policies, and the Sealed provider guarantee does not cover the operators of external stores.

---

## 6. Acceptable Use

You agree not to use the Service to:
- Violate any applicable law or third-party rights;
- Store or distribute unlawful material, malware, or abusive payloads;
- Probe, scan, overwhelm, or attempt to bypass authentication, mode-segregation controls, rate limits, quotas, or security controls (except responsible vulnerability disclosure in accordance with [SECURITY.md](../SECURITY.md)); or
- Resell or redistribute hosted beta capacity as a commercial service without our prior written permission.

---

## 7. No Warranty ("AS IS")

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE ITNORY FREE BETA SERVICE IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"**, WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND.

WE EXPRESSLY DISCLAIM ALL WARRANTIES, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, UNINTERRUPTED AVAILABILITY, ERROR-FREE OPERATION, OR DATA DURABILITY.

Because Itnory is an individually operated free beta:
- There is **no uptime Service Level Agreement (SLA)**;
- Bugs, breaking changes, or data loss may occur; and
- You should maintain independent local backups or periodic exports (`GET /export`) of any important records.

Nothing in this section excludes or limits any warranty or statutory consumer right that cannot be lawfully excluded under applicable law (including mandatory consumer protections in the Republic of Korea, the EEA, or the UK).

---

## 8. Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
- IN NO EVENT WILL ALLEN LIM (ALLEN LABS) OR CONTRIBUTORS BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, PROFITS, REVENUE, OR GOODWILL, ARISING OUT OF OR RELATED TO YOUR USE OF (OR INABILITY TO USE) THE FREE BETA SERVICE.
- OUR TOTAL AGGREGATE LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATING TO THE FREE BETA SERVICE SHALL NOT EXCEED THE GREATER OF (A) THE AMOUNT YOU PAID US FOR THE SERVICE IN THE 12 MONTHS PRECEDING THE CLAIM (WHICH IS KRW 0 / USD $0 DURING THE FREE BETA) OR (B) USD $50 (OR EQUIVALENT LOCAL CURRENCY).

**Mandatory Law Carve-Out:** Nothing in these Terms limits or excludes liability for death or personal injury caused by negligence, fraud or fraudulent misrepresentation, willful misconduct, gross negligence, or any other liability that cannot be limited or excluded under mandatory laws applicable to you (including under Republic of Korea law or EU/EEA member state law).

---

## 9. Suspension and Termination

- **By You:** You may stop using the Service, export Your Data, and request deletion of your account or waitlist entry at any time.
- **By Us:** We may suspend or terminate access to the free beta if you violate these Terms, pose a security or abuse risk, or if we discontinue the beta program. Except in urgent security, abuse, or legal compliance situations, we will provide reasonable advance notice (at least **30 days** for program discontinuation) so you can export Your Data before termination takes effect.

---

## 10. Changes to These Terms

Because these Terms are a draft for an individually operated free beta, we may revise them from time to time. If we make material changes affecting active beta users or waitlist subscribers, we will provide at least **14 days' advance notice** (and at least **30 days** for pricing or paid-transition changes under Section 4) via email and by posting the updated Terms in this repository. Continued use of the Service after the updated Terms take effect constitutes acceptance; if you do not agree, you may export Your Data and close your account before the effective date.

---

## 11. Governing Law and Disputes

These Terms are governed by and construed in accordance with the laws of the **Republic of Korea**, without regard to conflict-of-law principles. Any dispute arising out of or relating to these Terms or the Service that cannot be resolved amicably shall be submitted to the competent court having jurisdiction under the Civil Procedure Act of the Republic of Korea.

If you are a consumer residing in the Republic of Korea, the European Union / EEA, or the United Kingdom, you retain the benefit of any mandatory consumer protection provisions and statutory dispute venues provided by the laws of your country of residence.

---

## 12. Contact

Questions regarding these Terms or the Itnory free beta may be sent to:
- **Operator:** Allen Lim (Allen Labs — Individual Free Beta Operator)
- **Email:** `legal@allenlabs.org`
- **Privacy Inquiries:** `privacy@allenlabs.org`
- **Security Reports:** See [SECURITY.md](../SECURITY.md)
- **Repository:** https://github.com/allenlabs/memory-provider
