/**
 * A `like` filter on the generic SMRT collection surface matches its value as
 * literal text (S5 audit): `%`, `_` and `\` are not wildcards or escapes.
 */
import { randomUUID } from 'node:crypto';
import {
  field,
  getTestDatabase,
  normalizeDataQueryRequest,
  SmrtCollection,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import type { DataSurfaceExecutionContext } from './data-surface.js';
import {
  clearSmrtCollectionQuerySchemaCache,
  createSmrtCollectionDataSurfaceDefinition,
} from './smrt-collection-data-surface.js';

@smrt()
class LiteralLikeNote extends SmrtObject {
  @field({ type: 'text', required: true })
  body = '';
}

class LiteralLikeNoteCollection extends SmrtCollection<LiteralLikeNote> {
  static readonly _itemClass = LiteralLikeNote;
}

const BODIES = ['100% done', '100 done', 'a_b', 'axb', 'c\\d', 'cd'];

let db: DatabaseInterface | undefined;

afterEach(async () => {
  await (db as { close?: () => Promise<void> } | undefined)?.close?.();
  db = undefined;
});

for (const type of ['sqlite', 'pglite'] as const) {
  describe.skipIf(type === 'pglite' && !process.env.SMRT_TEST_PGLITE_MODULE)(
    `data query like is literal (${type})`,
    () => {
      it('matches the value as a substring and nothing else', async () => {
        clearSmrtCollectionQuerySchemaCache();
        db = await getTestDatabase({ type, classes: ['LiteralLikeNote'] });
        const notes = await LiteralLikeNoteCollection.create({ db });
        for (const [index, body] of BODIES.entries()) {
          await (await notes.create({ body, slug: `note-${index}` })).save();
        }
        const definition = await createSmrtCollectionDataSurfaceDefinition({
          qualifiedName: 'LiteralLikeNote',
          collectionName: 'notes',
          exclude: ['context', 'slug'],
          collection: () => notes,
        });
        const search = async (value: string) => {
          const request = normalizeDataQueryRequest(
            {
              version: 1,
              requestId: `like-${randomUUID()}`,
              mode: 'rows',
              projection: ['id', 'body'],
              filter: {
                kind: 'condition',
                field: 'body',
                operator: 'like',
                value,
              },
              page: { kind: 'offset', offset: 0, limit: 10 },
            },
            definition.schema,
          );
          const result = (await definition.execute?.(definition, request, {
            run: { context: {} } as DataSurfaceExecutionContext['run'],
            principal: { userId: 'user-a', tenantId: null },
            signal: new AbortController().signal,
          } as DataSurfaceExecutionContext)) as { rows: { body: string }[] };
          return result.rows.map((row) => row.body).sort();
        };

        expect(await search('%')).toEqual(['100% done']);
        expect(await search('_')).toEqual(['a_b']);
        expect(await search('\\')).toEqual(['c\\d']);
        expect(await search('a_b')).toEqual(['a_b']);
        expect(await search('done')).toEqual(['100 done', '100% done']);
        expect(await search('%done%')).toEqual([]);
      });
    },
  );
}
