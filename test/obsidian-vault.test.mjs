import { test } from "node:test";
import assert from "node:assert/strict";
import { exportVault, importVault } from "../src/connectors/obsidian-vault.mjs";
import { parseMarkdown } from "../agent/vault.mjs";

const grant = { kind: "connector_plaintext", grantee: "obsidian", scope: ["a"] };
const assist = { id: "a", profile: "assist", sensitivity: "internal",
  owner: "user", created_at: "2026-01-01T00:00:00Z", payload: { message: "안녕" } };
const sealed = { id: "b", profile: "sealed", sensitivity: "restricted", ciphertext: "YWJjZA==" };

test("mixed vault preserves JSON, envelope and ciphertext across renames", () => {
  const records = [assist, sealed, { ...sealed, id: "c", profile: "share" }];
  const files = exportVault(records, { grant });
  assert.equal(files[0].path, "AMS/records/a.md");
  assert.match(files[0].content, /ams_id: a\nams_profile: assist\nams_sensitivity: internal/);
  assert.equal(parseMarkdown(files[1].content).ciphertext, sealed.ciphertext);
  files[0].path = "새 이름.md";
  assert.deepEqual(importVault(files), records);
});

test("Markdown payload and agent content remain readable and distinct", () => {
  for (const field of ["payload", "content"]) {
    const record = { id: "a", profile: "assist", sensitivity: "internal",
      [field]: "# 제목\r\n---\nams_status: ignored\n" };
    const files = exportVault([record], { grant });
    assert.equal(parseMarkdown(files[0].content).content, record[field]);
    assert.deepEqual(importVault(files), [record]);
  }
  assert.deepEqual(importVault([{ path: "x.md", content: "---\nprofile: assist\n---\nhi" },
    { path: ".trash/x.md", content: "ignored" }, { path: "other.md", content: "hello" }]),
    [{ id: null, profile: "assist", sensitivity: "internal", content: "hi" }]);
});

test("only a separate active grant covering each plaintext record works", () => {
  for (const denied of [undefined, { kind: "assist" }, { ...grant, revoked: true },
    { ...grant, active: false }, { ...grant, expires_at: "2000-01-01" },
    { ...grant, owner: "other" }, { ...grant, grantee: "notion" }, { ...grant, scope: [] }])
    assert.throws(() => exportVault([{ ...assist, grant }], { grant: denied }), /connector_plaintext/);
  assert.throws(() => exportVault([assist, { id: "d", profile: "assist", content: "" }],
    { grant }), /connector_plaintext/);
});

test("encrypted notes exclude unrelated fields and reject mixed or malformed bodies", () => {
  const [file] = exportVault([{ ...sealed, grant, provenance: { source: "secret" } }]);
  assert.doesNotMatch(file.content, /secret|connector_plaintext/);
  assert.match(file.content, /```ams-sealed\nYWJjZA==\n```\n$/);
  for (const field of ["content", "payload"])
    assert.throws(() => exportVault([{ ...sealed, [field]: "secret" }], { grant }), /plaintext/);
  assert.throws(() => importVault([{ ...file, content: file.content + "secret" }]), /ciphertext/);
  assert.throws(() => exportVault([{ ...sealed, ciphertext: "bad\nbody" }]), /ciphertext/);
});

test("unsafe filenames and duplicate IDs fail", () => {
  assert.throws(() => exportVault([{ ...sealed, id: "../x" }]), /Invalid/);
  assert.throws(() => exportVault([sealed, sealed]), /Duplicate/);
  const [file] = exportVault([sealed]);
  assert.throws(() => importVault([file, { ...file, path: "copy.md" }]), /Duplicate/);
});
