# Security Policy

Report vulnerabilities privately via GitHub Security Advisories on this
repository. Please do not open public issues for security reports.

Scope notes:
- Sealed and Connected-Share records are ciphertext; the provider must
  never receive plaintext or user keys for those profiles. Any path
  that breaks this is a critical vulnerability.
- Assist plaintext handling is grant-bound and exposure-logged.
- The dev bearer-token auth stub in `src/server.mjs` is not for
  production; production deployments must verify real identity tokens.
