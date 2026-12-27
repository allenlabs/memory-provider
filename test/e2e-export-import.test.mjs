import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Provider } from "../src/store.mjs";
import { sqliteDriver } from "../src/drivers/sqlite.mjs";
import { server } from "../src/server.mjs";

const owner = "alice";
const provenance = { source: "user" };
const note = { profile: "assist", content: "memo", provenance };

for (const [name, driver] of [["memory", undefined], ["sqlite", sqliteDriver()]]) {
  test(`${name} restores records exactly and keeps imported grants inactive`, async () => {
    const source = await new Provider().init();
    const sealed = await source.add(owner, { ciphertext: "opaque", provenance });
    const grant = await source.createGrant(owner, { kind: "assist", grantee: "agent" });
    const assist = await source.add(owner, { ...note, derived_from: [sealed.id] });
    const bundle = JSON.parse(JSON.stringify(await source.exportAll(owner)));
    const target = await new Provider(driver).init();
    const result = await target.importAll(owner, bundle);
    assert.equal(result.imported_records, 2);
    assert.equal(result.imported_grants, 1);
    for (const r of [sealed, assist]) assert.deepEqual(await target.get(owner, r.id), r);
    assert.deepEqual(await target.db.getGrant(grant.id), { ...grant, active: false });
    await assert.rejects(target.add(owner, note), /active Assist grant/);

    await target.forget(owner, sealed.id);
    await target.revokeGrant(owner, grant.id);
    const retry = await target.import(owner, bundle);
    assert.equal(retry.imported_records, 0);
    assert.equal(retry.imported_grants, 0);
    assert.deepEqual(retry.loss_report.map(x => x.reason), ["tombstone", "tombstone", "revoked"]);
    for (const r of [sealed, assist]) assert.equal(await target.get(owner, r.id), null);
    assert.equal((await target.db.getGrant(grant.id)).revoked, true);
    const fresh = new Provider();
    const after = await target.exportAll(owner);
    assert.deepEqual(after.records, []);
    assert.deepEqual(after.grants, []);
    assert.deepEqual((await fresh.importAll(owner, after)).loss_report, after.loss_report);
  });
}

test("incoming deletion and revocation win over duplicate live entries", async () => {
  const p = new Provider();
  const r = await p.add(owner, { ciphertext: "opaque", provenance });
  const g = await p.createGrant(owner, { kind: "share", grantee: "bob" });
  const bundle = await p.exportAll(owner);
  bundle.records.push({ ...r, status: "forgotten" });
  bundle.grants.push({ ...g, revoked: true });
  const target = new Provider();
  const report = await target.importAll(owner, bundle);
  assert.equal(report.loss_report.length, 4);
  assert.equal(await target.get(owner, r.id), null);
  assert.equal(await target.db.getGrant(g.id), null);
});

test("HTTP import handles large bundles, malformed JSON and owner mismatch", async t => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };
  const post = body => fetch(url + "/import", { method: "POST", headers, body });
  assert.equal((await post("{")).status, 400);
  const p = new Provider();
  const r = await p.add(owner, { ciphertext: "가".repeat(70000), provenance });
  const bundle = await p.exportAll(owner);
  bundle.records.unshift({ ...r, owner: "bob", id: "foreign" });
  const response = await post(JSON.stringify(bundle));
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.imported_records, 1);
  assert.equal(report.loss_report[0].id, "foreign");
  const exported = await (await fetch(url + "/export", { headers })).json();
  assert.deepEqual(exported.records, [r]);
});
