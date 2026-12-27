// EdgeEver connector for Agentic Memory Standard (AMS).
//
// Translates AMS MemoryRecords to/from EdgeEver notes over HTTP.
//
// API ASSUMPTIONS (exact EdgeEver HTTP API spec is not finalized here;
// implemented as a standard REST JSON API over /api/notes):
// - Auth: Bearer token sent via `Authorization: Bearer <token>`.
// - Content negotiation: JSON (`Content-Type: application/json`,
//   `Accept: application/json`).
// - Endpoints:
//     POST   /api/notes          Create a note. Returns 200/201 with the
//                                created note JSON (direct object, or wrapped
//                                under `{ note }` / `{ data }`).
//     GET    /api/notes          List notes. Optional query parameters
//                                (`tag`, `limit`, `cursor`). Returns an array
//                                of notes or `{ notes | data | items: [...] }`.
//     GET    /api/notes/:id      Fetch a single note by id. Returns 200 with
//                                note JSON, or 404 if not found.
//     PUT    /api/notes/:id      Replace/update a note by id. Returns 200 with
//                                updated note JSON.
//     DELETE /api/notes/:id      Delete a note by id. Returns 200/204 on
//                                success, or 404 if not found.
// - Assumed Note JSON shape:
//     {
//       id: string,
//       title: string,
//       body: string,            // ciphertext by default; plaintext only with grant
//       tags: string[],          // e.g. ["ams", "ams:profile:sealed", "ams:type:fact"]
//       metadata: {              // AMS record envelope metadata
//         ams_version: "0.1",
//         record_id: string,
//         owner: string | null,
//         profile: "sealed" | "share" | "assist",
//         type: string,
//         provenance: object | null,
//         derived_from: string[],
//         supersedes: string | null,
//         status: string,
//         created_at: string,
//         payload_mode: "ciphertext" | "plaintext",
//         content_encoding?: "text" | "json",
//         ciphertext?: string | null
//       },
//       created_at?: string,
//       updated_at?: string
//     }
//
// SECURITY INVARIANT:
// Storing a MemoryRecord with a plaintext payload is ONLY permitted when an
// active `connector_plaintext` grant authorizes it. Without such a grant, the
// connector rejects the operation locally before issuing any HTTP request.

export const CONNECTOR_PLAINTEXT_GRANT = "connector_plaintext";
const DEFAULT_GRANTEE = "edgeever";
const AMS_VERSION = "0.1";

export class ConnectorGrantError extends Error {
  constructor(message = "plaintext payload requires an active connector_plaintext grant") {
    super(message);
    this.name = "ConnectorGrantError";
    this.code = "CONNECTOR_PLAINTEXT_GRANT_REQUIRED";
  }
}

export class EdgeEverApiError extends Error {
  constructor(message, { status, statusText = "", body = null, method, path } = {}) {
    super(message);
    this.name = "EdgeEverApiError";
    this.status = status;
    this.statusText = statusText;
    this.body = body;
    this.method = method;
    this.path = path;
  }
}

export function hasPlaintextPayload(record) {
  if (!record || typeof record !== "object") return false;
  if (record.content !== null && record.content !== undefined && record.content !== "") {
    return true;
  }
  return record.profile === "assist";
}

export function hasActiveConnectorPlaintextGrant(
  grants,
  record,
  { grantee = DEFAULT_GRANTEE, now = Date.now() } = {},
) {
  if (!Array.isArray(grants) || grants.length === 0) return false;
  const recordId = record?.id ?? null;
  const recordOwner = record?.owner ?? null;

  return grants.some((grant) => {
    if (!grant || typeof grant !== "object") return false;
    if (grant.kind !== CONNECTOR_PLAINTEXT_GRANT) return false;
    if (grant.revoked === true) return false;
    if (grant.active === false) return false;

    if (grant.expires_at !== null && grant.expires_at !== undefined) {
      const expiresAtMs = Date.parse(grant.expires_at);
      if (Number.isNaN(expiresAtMs) || expiresAtMs <= now) return false;
    }

    if (grant.owner && recordOwner && grant.owner !== recordOwner) {
      return false;
    }

    if (
      grant.grantee &&
      grant.grantee !== "*" &&
      grant.grantee !== "all" &&
      grant.grantee !== grantee
    ) {
      return false;
    }

    if (grant.scope === undefined || grant.scope === null || grant.scope === "all") {
      return true;
    }
    if (Array.isArray(grant.scope)) {
      return recordId !== null && grant.scope.includes(recordId);
    }
    return false;
  });
}

function validateRecordForWrite(record) {
  if (!record || typeof record !== "object") {
    throw new TypeError("record must be an object");
  }
  if (record.status === "forgotten") {
    throw new Error("cannot save a forgotten MemoryRecord");
  }
  const hasCiphertext =
    typeof record.ciphertext === "string" && record.ciphertext.length > 0;
  const hasContent =
    record.content !== null && record.content !== undefined && record.content !== "";
  if (record.profile === "assist" && !hasContent) {
    throw new Error("assist MemoryRecord requires content");
  }
  if (!hasCiphertext && !hasContent) {
    throw new Error("MemoryRecord must include ciphertext or content");
  }
}

export function recordToNotePayload(record, { title } = {}) {
  validateRecordForWrite(record);
  const plaintext = hasPlaintextPayload(record);
  const profile = record.profile ?? (plaintext ? "assist" : "sealed");
  const type = record.type ?? "fact";
  const recordId = record.id ?? null;

  let body;
  let contentEncoding;
  if (plaintext) {
    if (typeof record.content === "string") {
      body = record.content;
      contentEncoding = "text";
    } else {
      body = JSON.stringify(record.content);
      contentEncoding = "json";
    }
  } else {
    body = record.ciphertext;
  }

  const metadata = {
    ams_version: AMS_VERSION,
    record_id: recordId,
    owner: record.owner ?? null,
    profile,
    type,
    provenance: record.provenance ?? null,
    derived_from: Array.isArray(record.derived_from) ? [...record.derived_from] : [],
    supersedes: record.supersedes ?? null,
    status: record.status ?? "active",
    created_at: record.created_at ?? new Date().toISOString(),
    payload_mode: plaintext ? "plaintext" : "ciphertext",
  };
  if (plaintext) {
    metadata.content_encoding = contentEncoding;
    if (record.ciphertext != null) metadata.ciphertext = record.ciphertext;
  }

  const tags = [
    "ams",
    `ams:profile:${profile}`,
    `ams:type:${type}`,
  ];

  const payload = {
    title: title ?? `ams:${type}:${recordId ?? "record"}`,
    body,
    tags,
    metadata,
  };
  if (recordId !== null) payload.id = recordId;
  return payload;
}

function tagValue(tags, prefix) {
  if (!Array.isArray(tags)) return null;
  const match = tags.find((t) => typeof t === "string" && t.startsWith(prefix));
  return match ? match.slice(prefix.length) : null;
}

export function noteToMemoryRecord(note) {
  if (!note || typeof note !== "object") {
    throw new TypeError("note must be an object");
  }
  const meta = note.metadata && typeof note.metadata === "object" ? note.metadata : {};
  const profile = meta.profile ?? tagValue(note.tags, "ams:profile:") ?? "sealed";
  const type = meta.type ?? tagValue(note.tags, "ams:type:") ?? "fact";
  const payloadMode =
    meta.payload_mode ?? (profile === "assist" ? "plaintext" : "ciphertext");

  let content = null;
  let ciphertext = null;
  if (payloadMode === "plaintext") {
    if (meta.content_encoding === "json" && typeof note.body === "string") {
      content = JSON.parse(note.body);
    } else {
      content = note.body ?? null;
    }
    ciphertext = meta.ciphertext ?? null;
  } else {
    ciphertext = note.body ?? null;
  }

  return {
    id: meta.record_id ?? note.id ?? null,
    owner: meta.owner ?? null,
    profile,
    content,
    ciphertext,
    type,
    provenance: meta.provenance ?? null,
    derived_from: Array.isArray(meta.derived_from) ? [...meta.derived_from] : [],
    supersedes: meta.supersedes ?? null,
    status: meta.status ?? "active",
    created_at: meta.created_at ?? note.created_at ?? null,
  };
}

function unwrapNote(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (payload.note && typeof payload.note === "object") return payload.note;
  if (payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)) {
    return payload.data;
  }
  return payload;
}

function unwrapNoteList(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    if (Array.isArray(payload.notes)) return payload.notes;
    if (Array.isArray(payload.data)) return payload.data;
    if (Array.isArray(payload.items)) return payload.items;
  }
  return [];
}

function normalizeBaseUrl(baseUrl) {
  if (typeof baseUrl !== "string" || !baseUrl.trim()) {
    throw new TypeError("baseUrl must be a non-empty URL string");
  }
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new TypeError(`invalid baseUrl: ${baseUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError(`baseUrl must use http or https protocol: ${baseUrl}`);
  }
  return baseUrl.replace(/\/+$/, "");
}

function assertNoteId(noteId) {
  if (typeof noteId !== "string" || !noteId.trim()) {
    throw new TypeError("noteId must be a non-empty string");
  }
  return noteId;
}

export class EdgeEverConnector {
  #token;
  #fetch;
  #headers;

  constructor(baseUrlOrOptions, token, options = {}) {
    const opts =
      typeof baseUrlOrOptions === "object" && baseUrlOrOptions !== null
        ? baseUrlOrOptions
        : { baseUrl: baseUrlOrOptions, token, ...options };

    this.baseUrl = normalizeBaseUrl(opts.baseUrl);
    if (typeof opts.token !== "string" || !opts.token.trim()) {
      throw new TypeError("token must be a non-empty string");
    }
    this.#token = opts.token;

    const fetchImpl = opts.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new TypeError("fetch must be a function");
    }
    this.#fetch = fetchImpl;
    this.#headers = opts.headers && typeof opts.headers === "object"
      ? { ...opts.headers }
      : {};
    this.grantee = opts.grantee ?? DEFAULT_GRANTEE;
    this.grants = opts.grants ?? [];
  }

  async #resolveGrants(record, options = {}) {
    const source =
      options.grants !== undefined
        ? options.grants
        : options.grant !== undefined
          ? [options.grant]
          : this.grants;
    const resolved =
      typeof source === "function" ? await source(record?.owner ?? null, record) : source;
    return Array.isArray(resolved) ? resolved : [];
  }

  async #assertWriteAllowed(record, options = {}) {
    validateRecordForWrite(record);
    if (!hasPlaintextPayload(record)) return;

    const grants = await this.#resolveGrants(record, options);
    const allowed = hasActiveConnectorPlaintextGrant(grants, record, {
      grantee: this.grantee,
      now: options.now ?? Date.now(),
    });
    if (!allowed) {
      throw new ConnectorGrantError(
        `storing plaintext payload in EdgeEver requires an active ${CONNECTOR_PLAINTEXT_GRANT} grant`,
      );
    }
  }

  async #request(method, path, { body, allowNotFound = false } = {}) {
    const url = `${this.baseUrl}${path}`;
    const headers = {
      ...this.#headers,
      accept: "application/json",
      authorization: `Bearer ${this.#token}`,
    };
    const init = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    const res = await this.#fetch(url, init);
    if (allowNotFound && res.status === 404) {
      return { notFound: true, status: 404, data: null };
    }

    if (res.status === 204) {
      return { notFound: false, status: 204, data: null };
    }

    let parsed = null;
    if (typeof res.text === "function") {
      const text = await res.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          if (res.ok) {
            throw new EdgeEverApiError(
              `EdgeEver ${method} ${path} returned invalid JSON`,
              { status: res.status, statusText: res.statusText, body: text, method, path },
            );
          }
          parsed = text;
        }
      }
    } else if (typeof res.json === "function") {
      parsed = await res.json();
    }

    if (!res.ok) {
      const detail =
        parsed && typeof parsed === "object"
          ? parsed.error ?? parsed.message ?? res.statusText
          : typeof parsed === "string" && parsed
            ? parsed
            : res.statusText;
      throw new EdgeEverApiError(
        `EdgeEver ${method} ${path} failed (${res.status}): ${detail || "request error"}`,
        { status: res.status, statusText: res.statusText, body: parsed, method, path },
      );
    }

    return { notFound: false, status: res.status, data: parsed };
  }

  async save(record, options = {}) {
    await this.#assertWriteAllowed(record, options);
    const payload = recordToNotePayload(record, { title: options.title });
    const { data } = await this.#request("POST", "/api/notes", { body: payload });
    const note = unwrapNote(data) ?? payload;
    return {
      noteId: note.id ?? payload.id ?? null,
      record: noteToMemoryRecord(note),
      note,
    };
  }

  async read(noteId) {
    assertNoteId(noteId);
    const { notFound, data } = await this.#request(
      "GET",
      `/api/notes/${encodeURIComponent(noteId)}`,
      { allowNotFound: true },
    );
    if (notFound || !data) return null;
    const note = unwrapNote(data);
    return note ? noteToMemoryRecord(note) : null;
  }

  async get(noteId) {
    return this.read(noteId);
  }

  async list(query = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) params.set(key, String(value));
    }
    const qs = params.toString();
    const path = qs ? `/api/notes?${qs}` : "/api/notes";
    const { data } = await this.#request("GET", path);
    return unwrapNoteList(data).map(noteToMemoryRecord);
  }

  async update(noteId, record, options = {}) {
    assertNoteId(noteId);
    await this.#assertWriteAllowed(record, options);
    const payload = recordToNotePayload(record, { title: options.title });
    const { data } = await this.#request(
      "PUT",
      `/api/notes/${encodeURIComponent(noteId)}`,
      { body: payload },
    );
    const note = unwrapNote(data) ?? { ...payload, id: noteId };
    return {
      noteId: note.id ?? noteId,
      record: noteToMemoryRecord(note),
      note,
    };
  }

  async delete(noteId) {
    assertNoteId(noteId);
    const { notFound } = await this.#request(
      "DELETE",
      `/api/notes/${encodeURIComponent(noteId)}`,
      { allowNotFound: true },
    );
    return !notFound;
  }
}
