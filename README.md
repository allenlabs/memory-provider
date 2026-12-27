# Allen Labs Memory Provider

One implementation serving all three AMS profiles:

- **AMS-Sealed** — ciphertext only; the provider never sees plaintext or keys.
- **AMS-Connected-Share** — client re-encryption to chosen recipients
  under DisclosureGrants; the provider stays blind.
- **AMS-Connected-Assist** — plaintext processing only under an explicit
  Assist grant, with exposure logging.

Spec: https://github.com/allenlabs/agentic-memory-standard

Status: early implementation. Not yet deployed for public sign-up.
