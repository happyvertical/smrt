/**
 * An MCP list filters and sorts by a linked record's label only for a caller
 * who may read the linked model, as the REST list does: in process and in both
 * emitted servers.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EmittedProject,
  emitTransports,
} from '../__tests__/fixtures/emitted-transports.js';
import { field, foreignKey } from '../decorators/index.js';
import { SmrtObject } from '../object.js';
import { ObjectRegistry, smrt } from '../registry.js';
import { getTestDatabase } from '../testing/database.js';
import { MCPGenerator } from './mcp.js';

@smrt({ packageName: '@fixture/linked-label' })
class LabelOwner extends SmrtObject {
  @field() name = '';
}
@smrt({
  packageName: '@fixture/linked-label',
  display: { label: { via: 'ownerId', field: 'name', fallback: 'No owner' } },
})
class LabelMemo extends SmrtObject {
  @foreignKey(LabelOwner) ownerId = '';
  @field() body = '';
}

const CLASSES = [LabelOwner, LabelMemo].map(({ name }) => name);
const read = (name: string) =>
  `${ObjectRegistry.getClass(name)?.collection}.read`;

type List = (
  args: Record<string, unknown>,
  permissions: string[] | undefined,
) => Promise<{ isError?: boolean; structuredContent?: unknown }>;

describe('MCP lists by a linked label', () => {
  let db: Awaited<ReturnType<typeof getTestDatabase>>;
  let emitted: EmittedProject;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'smrt-linked-label-'));
    const dbUrl = join(directory, 'app.db');
    db = await getTestDatabase({
      type: 'sqlite',
      url: dbUrl,
      classes: CLASSES,
    });
    emitted = await emitTransports(CLASSES, { db, dbUrl });
    const owners = await ObjectRegistry.getCollection('LabelOwner', { db });
    const memos = await ObjectRegistry.getCollection('LabelMemo', { db });
    for (const name of ['Ada', 'Bea']) {
      const owner = await owners.create({ name });
      await memos.create({ ownerId: String(owner.id), body: `of ${name}` });
    }
  }, 60_000);
  afterAll(async () => {
    emitted?.dispose();
    await db?.close?.();
    rmSync(directory, { recursive: true, force: true });
  });

  const inProcess: List = (args, permissions) =>
    new MCPGenerator(
      { classNames: CLASSES },
      {
        db,
        user: { id: 'member' },
        ...(permissions ? { permissions } : { trustedOperator: true }),
      },
    ).handleToolCall({
      method: 'tools/call',
      params: { name: 'labelmemo_list', arguments: args },
    });
  const emittedServer =
    (modular: boolean): List =>
    async (args, permissions) => {
      const server = await emitted.mcp({
        modular,
        env: { SMRT_MCP_PERMISSIONS: permissions?.join(',') },
      });
      return server.call('labelmemo_list', args);
    };

  describe.each<[string, List, boolean]>([
    ['in process', inProcess, true],
    ['the single-file server', emittedServer(false), true],
    ['the modular server', emittedServer(true), false],
  ])('%s', (_name, list, sorts) => {
    const queries: Array<Record<string, unknown>> = [
      { where: { displayLabel: 'Ada' } },
      { where: { 'displayLabel like': 'A%' } },
      ...(sorts ? [{ orderBy: 'displayLabel DESC' }] : []),
    ];

    it('refuses a caller who may not read the linked model', async () => {
      for (const query of queries) {
        const answer = await list(query, [read('LabelMemo')]);
        const text = JSON.stringify(answer);
        expect(answer.isError, text).toBe(true);
        expect(text).toContain('PERMISSION_DENIED');
      }
      const plain = await list({}, [read('LabelMemo')]);
      expect(plain.isError, JSON.stringify(plain)).toBeFalsy();
      expect(JSON.stringify(plain)).not.toContain('"Ada"');
    });

    it('serves a reader of both models and the operator', async () => {
      for (const permissions of [
        [read('LabelMemo'), read('LabelOwner')],
        undefined,
      ]) {
        for (const query of queries) {
          const answer = await list(query, permissions);
          const text = JSON.stringify(answer);
          expect(answer.isError, text).toBeFalsy();
          expect(text).toContain('of Ada');
          if (query.where) expect(text).not.toContain('of Bea');
        }
      }
    });
  });
});
