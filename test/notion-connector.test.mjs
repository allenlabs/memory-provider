import { test } from "node:test";
import assert from "node:assert/strict";
import { NotionConnector } from "../src/connectors/notion.mjs";

const record = { id: "r1", profile: "assist", sensitivity: "private",
  created_at: "2026-01-01T00:00:00.000Z", payload: { message: "기억" } };
const grant = { kind: "connector_plaintext", grantee: "notion", scope: ["r1"] };

function mock() {
  const calls = [], responses = [];
  const client = new NotionConnector({ token: "secret", databaseId: "db",
    async fetch(url, options) {
      calls.push({ url, ...options, body: options.body && JSON.parse(options.body) });
      return responses.shift() ?? Response.json({ id: "p1" });
    } });
  return { client, calls, responses };
}

test("plaintext authorization fails before any request", async () => {
  const { client, calls } = mock();
  for (const denied of [undefined, { kind: "assist" }, { ...grant, revoked: true },
    { ...grant, active: false }, { ...grant, expires_at: "2000-01-01" },
    { ...grant, scope: [] }, { ...grant, owner: "other" }, { ...grant, grantee: "other" }])
    await assert.rejects(client.save(record, { grant: denied }), /connector_plaintext/);
  await assert.rejects(client.save({ ...record, payload: "", ciphertext: "x" }), /connector_plaintext/);
  await assert.rejects(client.save({ ...record, payload: null, content: "x" }), /connector_plaintext/);
  await assert.rejects(client.save({ ...record, profile: "sealed" }, { grant }), /rejects plaintext/);
  assert.equal(calls.length, 0);
});

test("authorized JSON payload maps to page properties and round-trips", async () => {
  const { client, calls, responses } = mock();
  assert.deepEqual(await client.save(record, { grant }), { id: "p1" });
  const { url, headers, method, body } = calls[0];
  assert.equal(url, "https://api.notion.com/v1/pages");
  assert.equal(method, "POST");
  assert.equal(headers.Authorization, "Bearer secret");
  assert.ok(headers["Notion-Version"]);
  assert.deepEqual(body.parent, { database_id: "db" });
  const props = body.properties;
  assert.equal(props["AMS ID"].title[0].text.content, record.id);
  assert.equal(props.profile.select.name, "assist");
  assert.equal(props.sensitivity.select.name, "private");
  assert.equal(props.created.date.start, record.created_at);
  responses.push(Response.json({ properties: props }), Response.json({ results: body.children }));
  assert.deepEqual(await client.read("p1"), record);
  assert.equal(calls[1].url, url + "/p1");
  assert.equal(calls[2].url, "https://api.notion.com/v1/blocks/p1/children");
});

test("ciphertext needs no grant and supports paginated blocks", async () => {
  const { client, calls, responses } = mock();
  const sealed = { ...record, profile: "sealed", payload: null, ciphertext: "🔒".repeat(101000) };
  await client.save(sealed);
  const { properties, children } = calls[0].body;
  assert.equal(children.length, 2);
  for (const block of children)
    for (const run of block.paragraph.rich_text) {
      assert.ok(run.text.content.length <= 2000);
      assert.ok(run.text.content.isWellFormed());
    }
  responses.push(Response.json({ properties }),
    Response.json({ results: [children[0]], has_more: true, next_cursor: "a+b" }),
    Response.json({ results: [children[1]], has_more: false }));
  assert.deepEqual(await client.read("p1"), sealed);
  assert.match(calls.at(-1).url, /start_cursor=a%2Bb$/);
});

test("archive patches the page and propagates HTTP failures", async () => {
  const { client, calls, responses } = mock();
  await client.archive("p1");
  assert.equal(calls[0].url, "https://api.notion.com/v1/pages/p1");
  assert.equal(calls[0].method, "PATCH");
  assert.deepEqual(calls[0].body, { archived: true });
  responses.push(new Response(null, { status: 403 }));
  await assert.rejects(client.read("p1"), /403/);
});
