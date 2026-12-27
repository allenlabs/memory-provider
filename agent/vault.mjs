import { watch } from 'node:fs';
import { readdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

const field = /^(ams_id|(?:ams_)?profile|(?:ams_)?sensitivity):[ \t]*(.*)$/;
const scalar = /^[\p{L}\p{N}_-]+$/u;

// Only interpret flat AMS properties. Keep unrelated YAML verbatim on ID changes.
export function parseMarkdown(text) {
  return parseNote(text)?.record ?? null;
}

export function parseNote(text) {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(text);
  if (!match || match.index !== 0) return null;
  const props = {};
  for (const line of match[1].split(/\r?\n/)) {
    const entry = field.exec(line);
    if (!entry) continue;
    const key = entry[1].replace(/^ams_/, '');
    const value = entry[2].replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
    if (key in props || !scalar.test(value)) throw Error(`Invalid or duplicate ${key}`);
    props[key] = value;
  }
  if (!props.profile && !props.id && !props.sensitivity) return null;
  const { id = null, profile = 'sealed', sensitivity = 'internal' } = props;
  const body = text.slice(match[0].length);
  const record = { id, profile, sensitivity, provenance: { source: 'obsidian', sensitivity },
    content: null, ciphertext: null };
  if (profile === 'assist') record.content = body;
  else {
    const block = /^```ams-(sealed|share)\r?\n([A-Za-z0-9_+\/=-]+)\r?\n```\s*$/.exec(body);
    if (!block || block[1] !== profile) throw Error(`Expected ${profile} ciphertext block`);
    record.ciphertext = block[2];
  }
  return { record, frontmatter: match[1] };
}

export async function readVault(vault) {
  const notes = [];
  async function scan(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue;
      const path = join(dir, item.name);
      if (item.isDirectory()) await scan(path);
      if (!item.isFile() || !/\.md$/i.test(item.name)) continue;
      const text = await readFile(path, 'utf8');
      try {
        const record = parseMarkdown(text);
        if (record) notes.push({ path, text, record });
      } catch (error) { throw Error(`${path}: ${error.message}`); }
    }
  }
  await scan(vault);
  return notes;
}

function checkId(id) {
  if (typeof id !== 'string' || !scalar.test(id)) throw Error('Invalid record ID');
}

export function formatMarkdown(record, metadata = null) {
  const { id, profile, sensitivity = record.provenance?.sensitivity ?? 'internal' } = record;
  checkId(id);
  if (typeof sensitivity !== 'string' || !scalar.test(sensitivity) || !['assist', 'sealed', 'share'].includes(profile))
    throw Error('Invalid record metadata');
  const body = profile === 'assist' ? record.content :
    '```ams-' + profile + '\n' + record.ciphertext + '\n```\n';
  if (typeof body !== 'string' || (profile !== 'assist' && !record.ciphertext))
    throw Error('Missing payload');
  const prefix = metadata ? 'ams_' : '';
  const extra = Object.entries(metadata ?? {}).map(([key, value]) =>
    `ams_${key}: ${JSON.stringify(value)}\n`).join('');
  const text = `---\nams_id: ${id}\n${prefix}profile: ${profile}\n${prefix}sensitivity: ${sensitivity}\n${extra}---\n${body}`;
  parseMarkdown(text);
  return text;
}

export async function writeRecord(vault, record) {
  const text = formatMarkdown(record);
  const path = join(vault, `${record.id}.md`);
  await writeFile(path, text, { flag: 'wx', mode: 0o600 });
  return path;
}

export async function saveId({ path, text, record }, id) {
  checkId(id);
  const updated = record.id ? text.replace(/^ams_id:.*$/m, `ams_id: ${id}`) :
    text.replace(/^\uFEFF?---[ \t]*(\r?\n)/, `$&ams_id: ${id}$1`);
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, updated, { flag: 'wx', mode: 0o600 });
  try {
    if (await readFile(path, 'utf8') !== text) throw Error(`Changed during sync: ${path}`);
    await rename(temp, path);
  } catch (error) { await unlink(temp); throw error; }
}

export function watchVault(vault, onChange) {
  return watch(vault, { recursive: true }, (event, name) => {
    if (!name || (/\.md$/i.test(name) && !name.split(sep).some(p => p.startsWith('.'))))
      onChange(event, name);
  });
}
