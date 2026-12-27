import { formatMarkdown, parseNote } from "../../agent/vault.mjs";
import { allowsPlaintext } from "./plaintext.mjs";

const fields = ["owner", "type", "created_at", "status", "supersedes", "derived_from"];

function checkDuplicate(ids, id) {
  if (id == null) return;
  if (ids.has(id)) throw Error("Duplicate ams_id " + id);
  ids.add(id);
}

// The grant comes from the caller, never from a note or record.
export function exportVault(records, { grant } = {}) {
  const ids = new Set();
  return records.map(record => {
    const { id, profile, payload, content, ciphertext } = record;
    checkDuplicate(ids, id);
    const metadata = {};
    for (const key of fields)
      if (record[key] !== undefined) metadata[key] = record[key];

    let body = content;
    if (profile === "assist") {
      if (!allowsPlaintext(grant, record, "obsidian"))
        throw Error("active connector_plaintext grant required");
      if (ciphertext != null || (payload != null) === (content != null))
        throw Error("Expected exactly one payload or content");
      if (payload != null) {
        metadata.payload_format = typeof payload === "string" ? "markdown" : "json";
        body = typeof payload === "string" ? payload : JSON.stringify(payload);
      }
    } else {
      if (payload != null || content != null) throw Error("Encrypted profile rejects plaintext");
      if (typeof ciphertext !== "string") throw Error("Expected ciphertext");
    }
    const markdown = formatMarkdown({ id, profile, content: body, ciphertext,
      sensitivity: record.sensitivity ?? record.provenance?.sensitivity }, metadata);
    return { path: `AMS/records/${id}.md`, content: markdown };
  });
}

export function importVault(files) {
  const ids = new Set(), records = [];
  for (const { path, content } of files) {
    if (!/\.md$/i.test(path) || path.split(/[\\/]/).some(part => part.startsWith("."))) continue;
    const note = parseNote(content);
    if (!note) continue;
    const { id, profile, sensitivity, ciphertext } = note.record;
    checkDuplicate(ids, id);
    const record = { id, profile, sensitivity };
    const metadata = {};
    for (const line of note.frontmatter.split(/\r?\n/)) {
      const match = /^ams_(\w+):\s*(.*)$/.exec(line);
      if (!match) continue;
      const [, key, value] = match;
      if (!fields.includes(key) && key !== "payload_format") continue;
      if (Object.hasOwn(metadata, key)) throw Error("Duplicate ams_" + key);
      metadata[key] = JSON.parse(value);
    }
    const { payload_format, ...envelope } = metadata;
    Object.assign(record, envelope);
    if (profile !== "assist") record.ciphertext = ciphertext;
    else if (payload_format === undefined) record.content = note.record.content;
    else if (payload_format === "markdown") record.payload = note.record.content;
    else if (payload_format === "json") record.payload = JSON.parse(note.record.content);
    else throw Error("Invalid payload format");
    records.push(record);
  }
  return records;
}
