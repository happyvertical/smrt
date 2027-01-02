import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { listJobHandlers, TaskRunner } from '@happyvertical/smrt-jobs';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyExtraction } from '../extraction-providers.js';
import * as models from '../models.js';
import { IngestionService } from '../server.js';
import { INTAKE_MAX_UPLOAD_BYTES } from '../svelte/local-intake-client.js';
import { createDocumentTools } from './document-tools.js';
import {
  createLocalIntake,
  DEFAULT_INTAKE_NAMES,
  displayFilename,
  type LocalIntake,
  MAX_INTAKE_UPLOAD_BYTES,
} from './intake.js';

const owner = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  userId: 'owner',
};
const other = { ...owner, tenantId: '22222222-2222-4222-8222-222222222222' };
const pdf = { filename: 'letter.pdf', bytes: Buffer.from('%PDF-1.4\n') };

describe('local intake', () => {
  let root: string;
  let db: DatabaseInterface;
  let intake: LocalIntake;
  let revoked: boolean;
  let checkedInTransaction: boolean;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'local-intake-'));
    db = await getTestDatabase({
      type: 'sqlite',
      url: `file:${join(root, 'intake.sqlite')}`,
      classes: [
        ...Object.keys(models),
        'Asset',
        'AssetAssociation',
        'AssetTag',
        'AssetType',
        'AssetStatus',
        'Folder',
        'SmrtJob',
        'SmrtJobEvent',
        'SmrtWorker',
      ],
    });
    revoked = false;
    checkedInTransaction = false;
    intake = createLocalIntake({
      database: async () => db,
      assetsDirectory: async () => root,
      isOwner: async (tenantId, userId, executor) => {
        if (executor && executor !== db) {
          await executor.query('SELECT 1');
          checkedInTransaction = true;
        }
        return (
          !revoked &&
          userId === owner.userId &&
          [owner.tenantId, other.tenantId].includes(tenantId)
        );
      },
      recognizePages: null,
      adapter: {
        async extract(request) {
          const result = emptyExtraction(request);
          result.status = 'unsupported';
          result.errors.push({
            category: 'unsupported_type',
            location: { kind: 'page', page: 1 },
          });
          return result;
        },
      },
    });
  });

  afterEach(async () => {
    await intake?.stop();
    intake?.release();
    await db?.close?.();
    await rm(root, { recursive: true, force: true });
  });

  it('uses the shared Unicode-safe label and never retains path components', async () => {
    const filename = 'private\\folder/invoice\u200c\u2764\ufe0f.pdf';
    expect(displayFilename(filename)).toBe('invoice\u2764.pdf');
    expect(displayFilename('letter\ud800.pdf')).toBe('letter.pdf');
    const session = await intake.session(owner);
    await expect(
      intake.owner.upload(session, { ...pdf, filename }),
    ).resolves.toMatchObject({
      duplicate: false,
    });
  });

  it('replays the receipt once per submission and rejects a changed payload', async () => {
    const session = await intake.session(owner);
    const submission = { ...pdf, requestId: 'upload-1' };
    const first = await intake.owner.upload(session, submission);
    const retry = await intake.owner.upload(session, submission);
    expect(first.duplicate).toBe(false);
    expect(retry).toEqual({ id: first.id, duplicate: true });
    const work = await db.query(
      'SELECT id FROM intake_dispatches WHERE tenant_id=? AND item_id=?',
      owner.tenantId,
      first.id,
    );
    expect(work.rows).toHaveLength(1);
    await expect(
      intake.owner.upload(session, {
        ...submission,
        bytes: Buffer.from('%PDF-1.4\nchanged'),
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    await expect(
      intake.owner.upload(session, {
        ...submission,
        requestId: 'invalid/id',
      }),
    ).rejects.toMatchObject({ code: 'invalid' });
    const next = await intake.owner.upload(session, {
      ...pdf,
      requestId: 'upload-2',
    });
    expect(next.id).not.toBe(first.id);
    expect((await intake.owner.list(session, {})).items).toHaveLength(2);
    const foreign = await intake.session(other);
    const separate = await intake.owner.upload(foreign, submission);
    expect(separate.id).not.toBe(first.id);
    expect(separate.duplicate).toBe(false);
  });

  it('binds the verified owner and rechecks scope on receipt, extraction and review', async () => {
    const principal = { ...owner };
    const minting = intake.session(principal);
    principal.tenantId = other.tenantId;
    const session = await minting;
    expect(session).toEqual(owner);
    await expect(intake.owner.list({ ...session }, {})).rejects.toMatchObject({
      code: 'forbidden',
    });
    const { id } = await intake.owner.upload(session, pdf);
    expect(checkedInTransaction).toBe(true);
    const foreign = await intake.session(other);
    expect((await intake.owner.list(foreign, {})).items).toEqual([]);
    await expect(intake.owner.get(foreign, id)).rejects.toThrow();
    await expect(
      withTenant(other, () => intake.run({ itemId: id, revision: 1 })),
    ).rejects.toThrow();
    await withTenant(owner, () => intake.run({ itemId: id, revision: 1 }));
    expect(await intake.owner.get(session, id)).toMatchObject({
      pages: [],
      unsupportedPages: [1],
      errors: ['unsupported_type'],
    });
    const { etag, reason } = await intake.owner.load(session, id);
    expect(reason).toBe('no_text');
    await intake.owner.resolve(session, {
      itemId: id,
      etag,
      requestId: 'close',
    });
    await expect(
      intake.owner.resolve(session, {
        itemId: id,
        etag,
        requestId: 'close-again',
      }),
    ).rejects.toMatchObject({ code: 'stale' });
    revoked = true;
    expect((await intake.owner.list(session, {})).items).toEqual([]);
    await expect(intake.owner.get(session, id)).rejects.toThrow();
    await expect(intake.session(owner)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('rejects a close when extraction finishes after the ETag check', async () => {
    const session = await intake.session(owner);
    const { id } = await intake.owner.upload(session, pdf);
    const { etag } = await intake.owner.load(session, id);
    const resolve = IngestionService.prototype.resolveItem;
    const race = vi.spyOn(IngestionService.prototype, 'resolveItem');
    race.mockImplementationOnce(async function (
      this: IngestionService,
      input,
      expected,
    ) {
      await withTenant(owner, () => intake.run({ itemId: id, revision: 1 }));
      return resolve.call(this, input, expected);
    });
    const input = { itemId: id, requestId: 'close', etag };
    try {
      await expect(intake.owner.resolve(session, input)).rejects.toMatchObject({
        code: 'stale',
      });
    } finally {
      race.mockRestore();
    }
    const current = await intake.owner.load(session, id);
    expect(current.etag).not.toBe(etag);
    expect(current.reason).toBe('no_text');
    expect(current.view.disposition).toBeUndefined();
    expect(
      (await db.query('SELECT id FROM intake_dispositions WHERE item_id=?', id))
        .rows,
    ).toEqual([]);
    await intake.owner.resolve(session, { ...input, etag: current.etag });
    expect(
      (await intake.owner.load(session, id)).view.disposition,
    ).toMatchObject({ kind: 'resolved_no_action' });
  });

  it('checks the owner before returning grants and consent again after reading text', async () => {
    const session = await intake.session(owner);
    const { id } = await intake.owner.upload(session, pdf);
    const shared = new Set<string>();
    const tools = createDocumentTools({
      owner: intake.owner,
      session: intake.session,
      shared: {
        ids: async () => new Set(shared),
        set: async (_, itemId, on) => {
          if (on) shared.add(itemId);
          else shared.delete(itemId);
        },
      },
    });
    const find = (name: string) =>
      tools.run('documents_find', owner, { name }, true);
    expect(await find('letter')).toMatchObject({ documents: [], notShared: 1 });
    expect(await find('other')).toMatchObject({ documents: [], notShared: 1 });
    await expect(tools.share(other, id, true)).rejects.toThrow();
    await tools.share(owner, id, true);
    expect(await find('letter')).toMatchObject({
      documents: [{ id, name: pdf.filename }],
    });
    vi.spyOn(intake.owner, 'get').mockImplementationOnce(async () => {
      shared.delete(id);
      return {
        id,
        state: 'completed',
        pages: [{ page: 1, text: 'private' }],
        unsupportedPages: [],
        errors: [],
      };
    });
    await expect(
      tools.run('documents_read', owner, { id }, true),
    ).rejects.toMatchObject({ code: 'forbidden' });
    revoked = true;
    await expect(tools.sharedIds(owner)).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('keeps one runner and drains maintenance before releasing its handler', async () => {
    const initialize = vi
      .spyOn(TaskRunner.prototype, 'initialize')
      .mockResolvedValue();
    const start = vi.spyOn(TaskRunner.prototype, 'start').mockResolvedValue();
    const stop = vi.spyOn(TaskRunner.prototype, 'stop').mockResolvedValue();
    try {
      await Promise.all([intake.start(db), intake.start(db)]);
      expect(initialize).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(1);
      await intake.stop();
      expect(stop).toHaveBeenCalledTimes(1);
      intake.release();
      expect(listJobHandlers()).not.toContain(DEFAULT_INTAKE_NAMES.jobHandler);
    } finally {
      initialize.mockRestore();
      start.mockRestore();
      stop.mockRestore();
    }
  });
});

it('does not unregister a replacement handler during old host teardown', () => {
  const make = () =>
    createLocalIntake({
      database: async () => {
        throw new Error('No database required');
      },
      assetsDirectory: async () => '/unused',
      isOwner: async () => false,
    });
  const first = make();
  const replacement = make();
  first.registerHandler();
  replacement.registerHandler();
  first.release();
  expect(listJobHandlers()).toContain(DEFAULT_INTAKE_NAMES.jobHandler);
  replacement.release();
  expect(listJobHandlers()).not.toContain(DEFAULT_INTAKE_NAMES.jobHandler);
});

it('uses the same upload cap in the browser and on the server', () => {
  expect(INTAKE_MAX_UPLOAD_BYTES).toBe(MAX_INTAKE_UPLOAD_BYTES);
});
