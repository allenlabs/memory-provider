# Itnory Free Beta — Terms of Service (DRAFT)

> **DRAFT — NOT LEGAL ADVICE**
>
> This document is a pre-launch **draft** prepared for the Itnory free beta.
> It is **not legal advice**, has not yet been finalized by qualified legal
> counsel, and is subject to revision before public launch. Bracketed items
> (such as `[legal@itnory.example]` and `[Governing Jurisdiction]`) are
> placeholders that must be completed before public sign-up opens.

- **Service:** Itnory (Free Beta)
- **Operator:** Allen Labs (`[Legal Entity Name / Address — update before launch]`)
- **Status:** Pre-Launch Draft
- **Effective Date:** `[Insert Effective Date before launch]`
- **Contact:** `[legal@itnory.example]`

---

## 1. Scope and Acceptance

These Terms of Service ("Terms") govern your access to and use of the **Itnory Free Beta** hosted service and waitlist ("Service"), operated by Allen Labs ("we," "us," or "our").

By joining the waitlist, accessing the Service, or storing records through Itnory, you agree to these Terms and acknowledge our [Privacy Policy (Draft)](./privacy.md).

**Open-Source Self-Hosting Note:** The underlying memory provider software is released under the **AGPL-3.0** license in [LICENSE](../LICENSE). These Terms apply only to the hosted Itnory beta service operated by us; they do not restrict your rights to self-host, modify, or run your own instance under AGPL-3.0.

---

## 2. Free Beta Program

1. **Free Beta Access:** Itnory is currently provided as an early-stage **free beta** for testing, evaluation, and early adoption of the Agentic Memory Standard (AMS).
2. **Waitlist and Invitations:** Access may be rolled out gradually via waitlist invitation. Joining the waitlist does not guarantee immediate access.
3. **Evolving Features and Quotas:** During the free beta, we may add, modify, throttle, or remove features, set storage or rate limits, or perform maintenance that temporarily interrupts access.
4. **Feedback:** If you voluntarily share feedback, bug reports, or suggestions regarding the Service, you grant us a non-exclusive, royalty-free right to use that feedback to improve Itnory and the open-source provider without obligation to you.

---

## 3. Your Data: Ownership, Export, and Deletion Rights

### 3.1 You Own Your Data
You retain all right, title, and interest in and to the memory records and data you store in Itnory ("Your Data"). You grant us only the limited technical right to host, transmit, and process Your Data as strictly necessary to operate the Service in accordance with the AMS profile you select:
- Under **AMS-Sealed** and **AMS-Connected-Share**, we store ciphertext only and never access your plaintext or encryption keys.
- Under **AMS-Connected-Assist** (if enabled), plaintext processing occurs only under an active, revocable Assist grant that you explicitly create.

We do not sell Your Data and do not use Your Data to train AI models.

### 3.2 Right to Export Data
You have the right to export Your Data at any time during the free beta at no charge:
- All non-forgotten memory records can be exported in the open, machine-readable AMS JSON format (e.g., via `GET /export`).
- Because Itnory implements the open Agentic Memory Standard and open-source provider schema, you can migrate exported data to a self-hosted deployment or another AMS-compatible provider without vendor lock-in.
- **Note for Sealed Records:** Exported Sealed records remain encrypted ciphertext; you must retain your client-side encryption keys to decrypt them.

### 3.3 Right to Delete Data
You have the right to delete Your Data at any time:
- **Record Deletion:** You may delete individual records (with provenance-based cascading deletion of derived records) via `DELETE /records/:id` or `ams_forget`.
- **Waitlist or Full Account Deletion:** You may request removal of your waitlist email or permanent deletion of your beta account and associated metadata at any time as described in Section 6 of our [Privacy Policy](./privacy.md).

---

## 4. Pricing and Advance Notice Before Any Paid Transition

1. **No Fees During Free Beta:** Use of the Itnory free beta is currently free of charge, and no payment method is required to join the waitlist or participate in the free beta.
2. **No Automatic Billing:** We will **never** automatically charge you or convert a free beta account into a paid subscription without your explicit opt-in and affirmative payment authorization.
3. **Advance Notice of Paid Transition:** Before introducing paid plans, converting any free beta features to paid tiers, or ending the free beta program, we will give you at least **30 days' advance written notice** via the email address associated with your waitlist or beta account (and via a prominent notice in the Service/repository).
4. **Exit Without Lock-In:** During the notice period prior to any paid transition or beta wind-down, you will retain full ability to **export Your Data** (`GET /export`) and/or **delete your account** at no cost if you choose not to subscribe to a paid plan.

---

## 5. Client-Side Key Responsibility

For **AMS-Sealed** (and **AMS-Connected-Share**) records, encryption and key management occur solely on your client or device. You are solely responsible for backing up and safeguarding your encryption keys. We do not have access to your keys and **cannot decrypt, recover, or restore** Sealed records if your keys are lost, corrupted, or compromised.

---

## 6. Acceptable Use

You agree not to use the Service to:
- Violate any applicable law or third-party rights;
- Store or distribute unlawful material, malware, or abusive payloads;
- Probe, scan, overwhelm, or attempt to bypass authentication, rate limits, quotas, or security controls (except responsible vulnerability disclosure in accordance with [SECURITY.md](../SECURITY.md)); or
- Resell or redistribute hosted beta capacity as a commercial service without our prior written permission.

---

## 7. No Warranty ("AS IS")

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE ITNORY FREE BETA SERVICE IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"**, WITH ALL FAULTS AND WITHOUT WARRANTY OF ANY KIND.

WE EXPRESSLY DISCLAIM ALL WARRANTIES, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NON-INFRINGEMENT, UNINTERRUPTED AVAILABILITY, ERROR-FREE OPERATION, OR DATA DURABILITY.

Because Itnory is a free beta:
- There is **no uptime Service Level Agreement (SLA)**;
- Bugs, breaking changes, or data loss may occur; and
- You should maintain independent local backups or periodic exports (`GET /export`) of any important records.

Nothing in this section excludes or limits any warranty or statutory consumer right that cannot be lawfully excluded under applicable law (including mandatory consumer protections in the EEA, UK, or the Republic of Korea).

---

## 8. Limitation of Liability

TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
- IN NO EVENT WILL ALLEN LABS OR ITS CONTRIBUTORS BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR ANY LOSS OF DATA, PROFITS, REVENUE, OR GOODWILL, ARISING OUT OF OR RELATED TO YOUR USE OF (OR INABILITY TO USE) THE FREE BETA SERVICE.
- OUR TOTAL AGGREGATE LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATING TO THE FREE BETA SERVICE SHALL NOT EXCEED THE GREATER OF (A) THE AMOUNT YOU PAID US FOR THE SERVICE IN THE 12 MONTHS PRECEDING THE CLAIM (WHICH IS USD $0 DURING THE FREE BETA) OR (B) USD $50 (OR EQUIVALENT LOCAL CURRENCY).

**Mandatory Law Carve-Out:** Nothing in these Terms limits or excludes liability for death or personal injury caused by negligence, fraud or fraudulent misrepresentation, willful misconduct, gross negligence, or any other liability that cannot be limited or excluded under mandatory laws applicable to you (including under EU/EEA member state law or South Korean law).

---

## 9. Suspension and Termination

- **By You:** You may stop using the Service, export Your Data, and request deletion of your account or waitlist entry at any time.
- **By Us:** We may suspend or terminate access to the free beta if you violate these Terms, pose a security or abuse risk, or if we discontinue the beta program. Except in urgent security, abuse, or legal compliance situations, we will provide reasonable advance notice (at least **30 days** for program discontinuation) so you can export Your Data before termination takes effect.

---

## 10. Changes to These Terms

Because these Terms are a pre-launch draft for a beta service, we may revise them from time to time. If we make material changes affecting active beta users or waitlist subscribers, we will provide at least **14 days' advance notice** (and at least **30 days** for pricing or paid-transition changes under Section 4) via email and by posting the updated Terms in this repository. Continued use of the Service after the updated Terms take effect constitutes acceptance; if you do not agree, you may export Your Data and close your account before the effective date.

---

## 11. Governing Law and Disputes

These Terms are governed by the laws of `[Governing Jurisdiction — finalize with legal counsel before launch]`, without regard to conflict-of-law principles.

If you are a consumer residing in the European Union / EEA, the United Kingdom, or the Republic of Korea, you retain the benefit of any mandatory consumer protection provisions and statutory dispute venues provided by the laws of your country of residence.

---

## 12. Contact

Questions regarding these Terms or the Itnory free beta may be sent to:
- **Email:** `[legal@itnory.example]`
- **Security Reports:** See [SECURITY.md](../SECURITY.md)
- **Repository:** https://github.com/allenlabs/memory-provider
