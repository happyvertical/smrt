export function base64(bytes) {
  let raw = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(raw);
}

export function unbase64(encoded) {
  return Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0));
}

const tenant = 'fixture-tenant-a';
const otherTenant = 'fixture-tenant-b';
const totalRows = 256;
const attachment = Uint8Array.from({ length: 256 * 1024 }, (_, index) => (index ^ (index >>> 9)) & 0xff);
const now = () => Math.round(performance.now());

async function digest(bytes) {
  const sha = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(sha), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function insert(query, records) {
  for (let start = 0; start < records.length; start += 32) {
    const batch = records.slice(start, start + 32);
    const params = batch.flatMap(({ id, tenant, body }) => [id, tenant, body]);
    const slots = batch.map((_, index) =>
      '(' + [1, 2, 3].map((column) => '$' + (index * 3 + column)).join(', ') + ')',
    );
    await query('INSERT INTO work (id, tenant, body) VALUES ' + slots.join(', '), params);
  }
}

async function create(db, version, records, bytes) {
  await db.transaction(async (query) => {
    await query('CREATE TABLE work (id INTEGER PRIMARY KEY, tenant TEXT NOT NULL, body TEXT NOT NULL)');
    await query('CREATE INDEX work_tenant_idx ON work (tenant, id)');
    await query('CREATE TABLE asset (id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL REFERENCES work(id), bytes ' +
      db.blobType + ' NOT NULL)');
    if (version === 2) await migrate(query);
    await insert(query, records);
    await query('INSERT INTO asset VALUES (1, 1, $1)', [bytes]);
  });
}

function migrate(query) {
  return query("ALTER TABLE work ADD COLUMN status TEXT NOT NULL DEFAULT 'saved'");
}

async function verify(db, version) {
  const rows = await db.query('SELECT id, tenant, body' + (version === 2 ? ', status' : '') + ' FROM work ORDER BY id');
  const tenantRows = await db.query('SELECT id FROM work WHERE tenant = $1 ORDER BY id', [tenant]);
  const assets = await db.query('SELECT bytes FROM asset WHERE id = 1 AND work_id = 1');
  if (rows.length !== totalRows || tenantRows.length !== totalRows - 1 || assets.length !== 1 ||
      !rows.every((row, index) => row.id === index + 1 && row.tenant === (index === 255 ? otherTenant : tenant) &&
        row.body === ('row-' + index + ':').padEnd(2048, 'x') && (version !== 2 || row.status === 'saved'))) {
    throw new Error('Fixture rows did not match');
  }
  const hash = await digest(assets[0].bytes);
  if (hash !== await digest(attachment)) throw new Error('Attachment digest did not match');
  return { rows: rows.length, tenantRows: tenantRows.length, attachmentBytes: assets[0].bytes.length, sha256: hash };
}

export async function runFixture(db, launch, artifacts) {
  const { phase, version } = launch;
  const started = now();
  if (phase === 'seed') {
    const records = Array.from({ length: totalRows }, (_, index) => ({
      id: index + 1,
      tenant: index === 255 ? otherTenant : tenant,
      body: ('row-' + index + ':').padEnd(2048, 'x'),
    }));
    await create(db, version, records, attachment);
    return { committedMs: now() - started, ...await verify(db, version) };
  }
  if (phase === 'upgrade') {
    await db.transaction(migrate);
    return { migratedMs: now() - started, ...await verify(db, version) };
  }
  if (phase === 'interrupt') {
    // Report while the write is still uncommitted. The host then force-stops the package.
    void db.transaction(async (query) => {
      await query("UPDATE work SET body = 'uncommitted' WHERE id = 1");
      await artifacts.interrupt();
      await new Promise(() => {});
    }).catch((error) => artifacts.fail(error));
    return null;
  }
  if (phase === 'restore') {
    if (!db.dump) {
      const { records, bytes } = JSON.parse(new TextDecoder().decode(await artifacts.read()));
      await create(db, version, records, unbase64(bytes));
    }
    return { restoredMs: now() - started, ...await verify(db, version) };
  }
  const facts = await verify(db, version);
  if (phase === 'backup') {
    let bytes;
    if (db.dump) {
      bytes = new Uint8Array(await (await db.dump()).arrayBuffer());
    } else {
      const records = await db.query('SELECT id, tenant, body FROM work ORDER BY id');
      const [asset] = await db.query('SELECT bytes FROM asset');
      bytes = new TextEncoder().encode(JSON.stringify({ records, bytes: base64(asset.bytes) }));
    }
    await artifacts.write(bytes);
    return { backupMs: now() - started, backupBytes: bytes.length, ...facts };
  }
  return { verifiedMs: now() - started, ...facts };
}
