import { readVault, saveId, writeRecord } from './vault.mjs';

export async function sync({ vault, server, token }) {
  if (!token) throw Error('Token required');
  async function request(path, record) {
    const response = await fetch(server.replace(/\/+$/, '') + path, {
      method: record ? 'POST' : 'GET', redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(record),
    });
    if (!response.ok) throw Error(path + ' HTTP ' + response.status + ' ' +
      (await response.json().catch(() => ({}))).error);
    return response.json();
  }

  const notes = await readVault(vault);
  const local = new Set();
  for (const { record: { id } } of notes) {
    if (!id) continue;
    if (local.has(id)) throw Error('Duplicate ams_id ' + id);
    local.add(id);
  }
  const { records, loss_report = [] } = await request('/export');
  const forgotten = new Set(loss_report.filter(r => r.reason === 'tombstone').map(r => r.id));
  const remote = new Map(records.map(r => [r.id, r]));
  const counts = { pushed: 0, pulled: 0, skipped: 0 };
  for (const note of notes) {
    const r = note.record;
    const existing = remote.get(r.id);
    if (existing || forgotten.has(r.id)) {
      if (!forgotten.has(r.id) && existing.status === 'active' &&
          (existing.profile !== r.profile || existing.content !== r.content ||
           existing.ciphertext !== r.ciphertext ||
           (existing.sensitivity ?? existing.provenance?.sensitivity ?? 'internal') !== r.sensitivity))
        throw Error('Conflicting immutable record ' + r.id);
      counts.skipped++;
      continue;
    }
    const created = await request('/records', r);
    await saveId(note, created.id);
    counts.pushed++;
  }
  for (const record of records) {
    if (record.status !== 'active' || local.has(record.id) || forgotten.has(record.id)) continue;
    await writeRecord(vault, record);
    counts.pulled++;
  }
  return counts;
}
