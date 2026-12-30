import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalPrivateAssetDriver,
  type LocalMigration,
  type LocalPortability,
  type LocalProfile,
  type LocalProfileContext,
  openLocalProfile,
} from '../local.js';
import {
  protectRecoveryArtifact,
  unprotectRecoveryArtifact,
} from '../local-protection.js';
import type { SmrtSqlitePlugin } from '../sqlite.js';

import { nodeSqlitePlugin } from './helpers/node-sqlite.js';

interface WorkRow {
  tenantId: string;
  actorUserId: string;
  title: string;
  attachment: string;
}

const initial: LocalMigration = {
  id: 'build_work',
  async apply(executor) {
    await executor.query(`CREATE TABLE work (tenantId TEXT NOT NULL, actorUserId TEXT NOT NULL,
      title TEXT PRIMARY KEY, attachment TEXT NOT NULL)`);
  },
};

const addStatus: LocalMigration = {
  id: 'work_status',
  async apply(executor) {
    await executor.query(
      "ALTER TABLE work ADD COLUMN status TEXT NOT NULL DEFAULT 'saved'",
    );
  },
};

function validateRows(
  data: unknown,
  tenantId: string,
  actorUserId: string,
  assetKeys: ReadonlySet<string>,
): asserts data is WorkRow[] {
  if (!Array.isArray(data)) throw new Error('Invalid records');
  for (const row of data) {
    if (
      typeof row?.title !== 'string' ||
      row.tenantId !== tenantId ||
      row.actorUserId !== actorUserId ||
      !assetKeys.has(row.attachment)
    ) {
      throw new Error('Invalid record scope');
    }
  }
}

const portable: LocalPortability = {
  async export({ executor, identity }) {
    const { rows } = await executor.query(
      'SELECT tenantId, actorUserId, title, attachment FROM work WHERE tenantId = ? ORDER BY title',
      identity.tenantId,
    );
    return rows;
  },
  validate(data, { identity, assetKeys }) {
    validateRows(data, identity.tenantId, identity.actorUserId, assetKeys);
  },
  async import({ executor }, data) {
    for (const row of data as unknown as WorkRow[]) {
      await executor.query(
        'INSERT INTO work (tenantId, actorUserId, title, attachment) VALUES (?, ?, ?, ?)',
        row.tenantId,
        row.actorUserId,
        row.title,
        row.attachment,
      );
    }
  },
};

async function saveWork(
  { executor, identity }: LocalProfileContext,
  title: string,
  attachment: string,
) {
  await executor.query(
    'INSERT INTO work (tenantId, actorUserId, title, attachment) VALUES (?, ?, ?, ?)',
    identity.tenantId,
    identity.actorUserId,
    title,
    attachment,
  );
}

const PASSPHRASE = 'family test backup passphrase';
const RECOVERY_HEADER_BYTES =
  `SMRT-MOBILE-1 ${'0'.repeat(8)} sha256:${'0'.repeat(64)}\n`.length;

async function rewriteArtifact(
  artifact: Blob,
  update: (payload: { [key: string]: any }) => void,
  alterBytes = false,
): Promise<Blob> {
  artifact = await unprotectRecoveryArtifact(artifact, PASSPHRASE);
  const header = await artifact.slice(0, RECOVERY_HEADER_BYTES).text();
  const length = Number.parseInt(header.split(' ')[1] ?? '', 16);
  const assetsOffset = RECOVERY_HEADER_BYTES + length;
  const payload = JSON.parse(
    await artifact.slice(RECOVERY_HEADER_BYTES, assetsOffset).text(),
  );
  update(payload);
  const manifest = Buffer.from(JSON.stringify(payload));
  const sizeField = manifest.byteLength.toString(16).padStart(8, '0');
  const digest = createHash('sha256').update(manifest).digest('hex');
  const assets = alterBytes
    ? [new Uint8Array([255]), artifact.slice(assetsOffset + 1)]
    : [artifact.slice(assetsOffset)];
  return protectRecoveryArtifact(
    new Blob([
      `SMRT-MOBILE-1 ${sizeField} sha256:${digest}\n`,
      manifest,
      ...assets,
    ]),
    PASSPHRASE,
  );
}

let root: string;
let plugin: SmrtSqlitePlugin;
let openProfiles: LocalProfile[];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'smrt-local-'));
  plugin = nodeSqlitePlugin(root);
  openProfiles = [];
});
afterEach(async () => {
  await Promise.all(openProfiles.map((profile) => profile.close()));
  rmSync(root, { recursive: true, force: true });
});

async function open(
  profileId: string,
  options: Partial<Parameters<typeof openLocalProfile>[0]> = {},
) {
  const profile = await openLocalProfile({
    application: 'app.example',
    profileId,
    migrations: [initial],
    portable,
    plugin,
    ...options,
  });
  openProfiles.push(profile);
  return profile;
}

async function close(profile: LocalProfile) {
  await profile.close();
  openProfiles.splice(openProfiles.indexOf(profile), 1);
}

function privateKey(tenantId: string): string {
  return `asset-private:/${tenantId}/owner-profile/assignment/asset-id.bin`;
}

describe('local profile on SQLite', () => {
  it('initializes offline once and reads the same tenant scope, work and attachment after reopening', async () => {
    const bytes = Uint8Array.from(
      { length: 60_000 },
      (_, index) => index % 251,
    );
    const profile = await open('offline');
    expect(await profile.getIdentity()).toBeNull();
    await expect(profile.transaction(async () => true)).rejects.toMatchObject({
      code: 'not-initialized',
    });
    let assetKey = '';
    const identity = await profile.setup(' Family ', async (context) => {
      assetKey = await context.assets.put(bytes);
      await saveWork(context, 'first assignment', assetKey);
    });
    expect(identity.ownerName).toBe('Family');
    await expect(profile.setup('Other')).rejects.toMatchObject({
      code: 'occupied',
    });
    await close(profile);

    const reopened = await open('offline');
    expect(await reopened.getIdentity()).toEqual(identity);
    await reopened.transaction(
      async ({ executor, identity: active, assets }) => {
        expect(active).toEqual(identity);
        expect(
          (
            await executor.query(
              'SELECT * FROM work WHERE tenantId = ?',
              active.tenantId,
            )
          ).rows,
        ).toEqual([
          {
            title: 'first assignment',
            attachment: assetKey,
            tenantId: identity.tenantId,
            actorUserId: identity.actorUserId,
          },
        ]);
        expect(await assets.read(assetKey)).toEqual(bytes);
        const emptyKey = await assets.put(new Uint8Array());
        expect(await assets.read(emptyKey)).toEqual(new Uint8Array());
        expect(await assets.remove(emptyKey)).toBe(true);
        expect(await assets.read(emptyKey)).toBeNull();
      },
    );
  });

  it('rolls back interrupted setup and compound writes, and supports clean retry', async () => {
    let abandonKey = '';
    let fail = true;
    let attemptedIdentity: LocalProfileContext['identity'] | undefined;
    const profile = await open('rollback', {
      seed: async (context) => {
        if (!fail) return;
        attemptedIdentity = context.identity;
        abandonKey = await context.assets.put(new Uint8Array([0, 42]));
        await saveWork(context, 'temporary', abandonKey);
        throw new Error('starter content failed');
      },
    });
    await expect(profile.setup('Owner')).rejects.toThrow(
      'starter content failed',
    );
    expect(await profile.getIdentity()).toBeNull();
    fail = false;
    expect(await profile.setup('Owner')).toEqual(attemptedIdentity);
    await expect(
      profile.transaction(async (context) => {
        abandonKey = await context.assets.put(new Uint8Array([42]));
        await saveWork(context, 'temporary', abandonKey);
        throw new Error('write interrupted');
      }),
    ).rejects.toThrow('write interrupted');
    await profile.transaction(async ({ executor, assets }) => {
      expect((await executor.query('SELECT * FROM work')).rows).toEqual([]);
      expect(await assets.read(abandonKey)).toBeNull();
    });
  });

  it('rejects private locators from a different tenant and a driver bound to a different dataset', async () => {
    const first = await open('first');
    const second = await open('second');
    const firstIdentity = await first.setup('First');
    const secondIdentity = await second.setup('Second');
    const firstKey = privateKey(firstIdentity.tenantId);
    const driver = createLocalPrivateAssetDriver(firstIdentity);
    expect(driver.maxAssetBytes).toBe(8 * 1024 * 1024);
    await first.transaction(async ({ executor }) => {
      await driver.write(executor, firstKey, new Uint8Array([0, 42]));
      expect(await driver.read(executor, firstKey)).toEqual(
        new Uint8Array([0, 42]),
      );
      await expect(
        driver.write(
          executor,
          privateKey(secondIdentity.tenantId),
          new Uint8Array([8]),
        ),
      ).rejects.toMatchObject({ code: 'incompatible' });
    });
    await second.transaction(async ({ executor }) => {
      await expect(driver.read(executor, firstKey)).rejects.toMatchObject({
        code: 'incompatible',
      });
      expect(
        (await executor.query('SELECT * FROM _smrt_mobile_assets')).rows,
      ).toEqual([]);
    });
  });

  it('rolls back a failed schema upgrade and preserves identity during the next successful upgrade', async () => {
    const original = await open('existing');
    const identity = await original.setup('Owner');
    await original.transaction(async (context) => {
      await saveWork(
        context,
        'assignment',
        await context.assets.put(new Uint8Array([7])),
      );
    });
    await close(original);

    const broken: LocalMigration = {
      id: addStatus.id,
      async apply(executor) {
        await addStatus.apply(executor);
        throw new Error('migration interrupted');
      },
    };
    const failing = await open('existing', { migrations: [initial, broken] });
    await expect(failing.upgrade()).rejects.toThrow('migration interrupted');
    await close(failing);

    const previous = await open('existing');
    expect(await previous.getIdentity()).toEqual(identity);
    await previous.transaction(async ({ executor }) => {
      expect(
        (await executor.query('PRAGMA table_info(work)')).rows.map(
          (row) => row.name,
        ),
      ).not.toContain('status');
    });
    await close(previous);

    const updated = await open('existing', {
      migrations: [initial, addStatus],
    });
    await updated.upgrade();
    await updated.transaction(async ({ executor, assets }) => {
      const { rows } = await executor.query(
        'SELECT status, attachment FROM work',
      );
      expect(rows[0]?.status).toBe('saved');
      expect(await assets.read(rows[0]?.attachment)).toEqual(
        new Uint8Array([7]),
      );
    });
    expect(await updated.getIdentity()).toEqual(identity);
  });

  it('validates recovery before destination writes and keeps both sides intact through failures and retry', async () => {
    const source = await open('source');
    const identity = await source.setup('Owner');
    const assetKey = privateKey(identity.tenantId);
    await source.transaction(async (context) => {
      await createLocalPrivateAssetDriver(context.identity).write(
        context.executor,
        assetKey,
        new Uint8Array([3, 4]),
      );
      await saveWork(context, 'original assignment', assetKey);
    });
    const backup = await source.exportBackup(PASSPHRASE);
    const transfer = await source.exportTransfer(PASSPHRASE);
    let rejectAfterInsert = true;
    const destination = await open('destination', {
      migrations: [initial, addStatus],
      portable: {
        ...portable,
        async import(context, data) {
          await portable.import(context, data);
          if (rejectAfterInsert) throw new Error('import interrupted');
        },
      },
    });
    const wrongApplication = await open('wrong-application', {
      application: 'other.example',
    });
    await expect(
      wrongApplication.restoreBackup(backup, PASSPHRASE),
    ).rejects.toMatchObject({
      code: 'incompatible',
    });
    await expect(
      destination.restoreBackup(transfer, PASSPHRASE),
    ).rejects.toMatchObject({
      code: 'incompatible',
    });
    await expect(
      destination.restoreBackup(backup, 'incorrect passphrase'),
    ).rejects.toMatchObject({ code: 'invalid-recovery' });
    await expect(source.exportBackup('short')).rejects.toMatchObject({
      code: 'invalid-passphrase',
    });
    const tail = new Uint8Array(await backup.slice(-1).arrayBuffer());
    const tampered = new Blob([
      backup.slice(0, -1),
      new Uint8Array([(tail[0] ?? 0) ^ 1]),
    ]);
    await expect(
      destination.restoreBackup(tampered, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'invalid-recovery' });
    const plaintext = await unprotectRecoveryArtifact(backup, PASSPHRASE);
    await expect(
      destination.restoreBackup(plaintext, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'invalid-recovery' });
    const backupHeader = await plaintext.slice(0, RECOVERY_HEADER_BYTES).text();
    const altered = (header: string) =>
      protectRecoveryArtifact(
        new Blob([header, plaintext.slice(RECOVERY_HEADER_BYTES)]),
        PASSPHRASE,
      );
    const badDigest = await altered(
      backupHeader.replace(/sha256:[a-f0-9]{64}/u, `sha256:${'0'.repeat(64)}`),
    );
    await expect(
      destination.restoreBackup(badDigest, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'invalid-recovery' });
    const wrongVersion = await altered(
      backupHeader.replace('MOBILE-1', 'MOBILE-2'),
    );
    await expect(
      destination.restoreBackup(wrongVersion, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'incompatible' });
    const wrongMigration = await rewriteArtifact(backup, (payload) => {
      payload.migrations[0] = 'other_migration';
    });
    await expect(
      destination.restoreBackup(wrongMigration, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'incompatible' });
    const wrongAsset = await rewriteArtifact(backup, () => {}, true);
    await expect(
      destination.restoreBackup(wrongAsset, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'invalid-recovery' });
    const foreignTenant = await rewriteArtifact(backup, (payload) => {
      payload.data[0].tenantId = 'foreign';
    });
    await expect(
      destination.restoreBackup(foreignTenant, PASSPHRASE),
    ).rejects.toMatchObject({ code: 'invalid-recovery' });
    expect(await destination.getIdentity()).toBeNull();
    await expect(
      destination.importTransfer(transfer, PASSPHRASE),
    ).rejects.toThrow('import interrupted');
    expect(await destination.getIdentity()).toBeNull();
    expect(await source.getIdentity()).toEqual(identity);
    rejectAfterInsert = false;
    expect(await destination.importTransfer(transfer, PASSPHRASE)).toEqual(
      identity,
    );
    await expect(
      destination.importTransfer(transfer, PASSPHRASE),
    ).rejects.toMatchObject({
      code: 'occupied',
    });
    await expect(
      destination.restoreBackup(backup, PASSPHRASE),
    ).rejects.toMatchObject({
      code: 'occupied',
    });

    await destination.transaction(async ({ executor, assets }) => {
      expect((await executor.query('SELECT * FROM work')).rows).toEqual([
        {
          title: 'original assignment',
          attachment: assetKey,
          tenantId: identity.tenantId,
          actorUserId: identity.actorUserId,
          status: 'saved',
        },
      ]);
      expect(await assets.read(assetKey)).toEqual(new Uint8Array([3, 4]));
    });
    const clean = await open('clean');
    expect(await clean.restoreBackup(backup, PASSPHRASE)).toEqual(identity);
    expect(
      await clean.transaction(({ assets }) => assets.read(assetKey)),
    ).toEqual(new Uint8Array([3, 4]));
  });

  it('accepts Android locale metadata on a fresh device without ignoring other tables', async () => {
    for (const schema of ['locale TEXT', 'work TEXT']) {
      const id = schema.startsWith('locale') ? 'android' : 'unrelated';
      const connection = await plugin.open({ profileId: id });
      for (const sql of [
        `CREATE TABLE android_metadata (${schema})`,
        "INSERT INTO android_metadata VALUES ('en_US')",
      ]) {
        await plugin.query({
          connectionId: connection.connectionId,
          sql,
          params: [],
        });
      }
      await plugin.close(connection);
      const profile = await open(id);
      if (id === 'android') {
        expect(await profile.getIdentity()).toBeNull();
        const identity = await profile.setup('Owner');
        expect(await profile.getIdentity()).toEqual(identity);
      } else {
        await expect(profile.setup('Owner')).rejects.toMatchObject({
          code: 'occupied',
        });
      }
      await close(profile);
    }
  });

  it('refuses to initialize over stray tables or a damaged profile', async () => {
    const external = await plugin.open({ profileId: 'external' });
    await plugin.query({
      connectionId: external.connectionId,
      sql: 'CREATE TABLE external_data (value TEXT)',
      params: [],
    });
    await plugin.close(external);
    const occupied = await open('external');
    await expect(occupied.setup('Owner')).rejects.toMatchObject({
      code: 'occupied',
    });
    await close(occupied);
    const damaged = await open('damaged');
    await damaged.setup('Owner');
    await close(damaged);
    const maintenance = await plugin.open({ profileId: 'damaged' });
    await plugin.query({
      connectionId: maintenance.connectionId,
      sql: 'DROP TABLE _smrt_mobile_assets',
      params: [],
    });
    await plugin.close(maintenance);
    const reopened = await open('damaged');
    await expect(reopened.getIdentity()).rejects.toMatchObject({
      code: 'corrupt-profile',
    });
    await expect(reopened.setup('Another owner')).rejects.toMatchObject({
      code: 'corrupt-profile',
    });
  });

  it('backs up and restores an attachment collection that exceeds a small in-memory file', async () => {
    const source = await open('attachment-library');
    const keys: string[] = [];
    const size = 6 * 1024 * 1024;
    await source.setup('Owner', async (context) => {
      for (const number of [1, 2, 3]) {
        const bytes = new Uint8Array(size);
        bytes[0] = number;
        bytes[size - 1] = number + 10;
        const key = await context.assets.put(bytes);
        await saveWork(context, `assignment-${number}`, key);
        keys.push(key);
      }
    });
    const backup = await source.exportBackup(PASSPHRASE);
    expect(backup.size).toBeGreaterThan(3 * size);
    const restored = await open('restored-library');
    await restored.restoreBackup(backup, PASSPHRASE);
    await restored.transaction(async ({ assets }) => {
      for (const [index, key] of keys.entries()) {
        const bytes = await assets.read(key);
        expect(bytes?.byteLength).toBe(size);
        expect(bytes?.[0]).toBe(index + 1);
        expect(bytes?.[size - 1]).toBe(index + 11);
      }
    });
  });

  it('reports SQLite capacity failures without initializing a partial destination', async () => {
    const source = await open('space-source');
    await source.setup('Owner', async (context) => {
      await saveWork(
        context,
        'assignment',
        await context.assets.put(new Uint8Array(256 * 1024)),
      );
    });
    const backup = await source.exportBackup(PASSPHRASE);
    const quotaPlugin: SmrtSqlitePlugin = {
      ...plugin,
      async open(request) {
        const opened = await plugin.open(request);
        await plugin.query({
          connectionId: opened.connectionId,
          sql: 'PRAGMA max_page_count = 10',
          params: [],
        });
        return opened;
      },
    };
    const target = await open('space-target', { plugin: quotaPlugin });
    await expect(target.restoreBackup(backup, PASSPHRASE)).rejects.toThrow();
    expect(await target.getIdentity()).toBeNull();
    await close(target);
    const retry = await open('space-target');
    expect(await retry.restoreBackup(backup, PASSPHRASE)).toEqual(
      await source.getIdentity(),
    );
  });
});
