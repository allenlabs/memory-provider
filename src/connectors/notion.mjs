const text = content => ({ type: "text", text: { content } });
const select = name => ({ select: name == null ? null : { name } });

function allowsPlaintext(grant, record) {
  return grant?.kind === "connector_plaintext" &&
    !grant.revoked && grant.active !== false &&
    (grant.owner == null || grant.owner === record.owner) &&
    (grant.grantee == null || grant.grantee === "notion") &&
    (grant.expires_at == null || Date.parse(grant.expires_at) > Date.now()) &&
    (grant.scope == null || grant.scope === "all" ||
      (Array.isArray(grant.scope) && grant.scope.includes(record.id)));
}

// Encode only the body fields. Never forward unrelated metadata or grants.
function bodyBlocks(record, grant) {
  const { payload, content, ciphertext } = record;
  const plaintext = payload != null || content != null;
  if (plaintext && !allowsPlaintext(grant, record))
    throw new Error("active connector_plaintext grant required");
  if (plaintext && ["sealed", "share"].includes(record.profile))
    throw new Error(`${record.profile} rejects plaintext`);
  if ([payload, content, ciphertext].filter(value => value != null).length !== 1)
    throw new Error("expected exactly one payload, content or ciphertext");

  const json = JSON.stringify({ payload, content, ciphertext });
  // Keep UTF-16 pairs intact and stay within Notion's rich text limits.
  const runs = [];
  for (let start = 0; start < json.length;) {
    let end = start + 2000;
    if (/[\uD800-\uDBFF]/.test(json.charAt(end - 1))) end--;
    runs.push(text(json.slice(start, end)));
    start = end;
  }
  const blocks = [];
  for (let i = 0; i < runs.length; i += 100)
    blocks.push({ object: "block", type: "paragraph",
      paragraph: { rich_text: runs.slice(i, i + 100) } });
  return blocks;
}

function joinText(runs) {
  return runs.map(run => run.plain_text ?? run.text.content).join("");
}

export class NotionConnector {
  #token;
  #fetch;

  constructor({ token, databaseId, fetch = globalThis.fetch }) {
    if (!token || !databaseId) throw new Error("token and databaseId required");
    this.#token = token;
    this.#fetch = fetch;
    this.databaseId = databaseId;
  }

  async #request(path, method = "GET", body) {
    const response = await this.#fetch(`https://api.notion.com/v1/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.#token}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Notion ${method} failed (HTTP ${response.status})`);
    return response.json();
  }

  // Supply a trusted grant separately from the record.
  async save(record, { grant } = {}) {
    const children = bodyBlocks(record, grant);
    return this.#request("pages", "POST", {
      parent: { database_id: this.databaseId },
      properties: {
        "AMS ID": { title: [text(record.id)] },
        profile: select(record.profile),
        sensitivity: select(record.sensitivity),
        created: { date: { start: record.created_at ?? record.created } },
      },
      children,
    });
  }

  async read(pageId) {
    const id = encodeURIComponent(pageId);
    const { properties } = await this.#request(`pages/${id}`);
    let body = "", cursor;
    do {
      const query = cursor ? "?start_cursor=" + encodeURIComponent(cursor) : "";
      const page = await this.#request(`blocks/${id}/children${query}`);
      for (const block of page.results) body += joinText(block.paragraph.rich_text);
      cursor = page.has_more && page.next_cursor;
    } while (cursor);

    const { payload, content, ciphertext } = JSON.parse(body);
    const record = {
      id: joinText(properties["AMS ID"].title),
      profile: properties.profile.select.name,
      created_at: properties.created.date.start,
    };
    if (properties.sensitivity?.select) record.sensitivity = properties.sensitivity.select.name;
    for (const [key, value] of Object.entries({ payload, content, ciphertext }))
      if (value !== undefined) record[key] = value;
    return record;
  }

  archive(pageId) {
    return this.#request(`pages/${encodeURIComponent(pageId)}`, "PATCH", { archived: true });
  }
}
