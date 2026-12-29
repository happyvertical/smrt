/**
 * Room and message search text is literal (S5 audit): `%`, `_` and `\` match
 * only themselves.
 */
import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatMessageCollection } from '../collections/ChatMessageCollection.js';
import { ChatRoomCollection } from '../collections/ChatRoomCollection.js';

const TENANT = '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const AUTHOR = '1a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d';
const TEXTS = ['100% done', '100 done', 'a_b', 'axb', 'c\\d', 'cd'];
const CASES: Array<[string, string[]]> = [
  ['%', ['100% done']],
  ['0%', ['100% done']],
  ['_', ['a_b']],
  ['a_b', ['a_b']],
  ['\\', ['c\\d']],
  ['done', ['100 done', '100% done']],
];

let db: DatabaseInterface | undefined;

afterEach(async () => {
  await (db as { close?: () => Promise<void> } | undefined)?.close?.();
  db = undefined;
});

for (const type of ['sqlite', 'pglite'] as const) {
  describe.skipIf(type === 'pglite' && !process.env.SMRT_TEST_PGLITE_MODULE)(
    `literal chat search (${type})`,
    () => {
      async function open(): Promise<DatabaseInterface> {
        db = await getTestDatabase({
          type,
          classes: ['ChatRoom', 'ChatThread', 'AgentSession', 'ChatMessage'],
          omitForeignKeyConstraints: true,
        });
        return db;
      }

      it('matches room names, descriptions and topics literally', async () => {
        const rooms = await ChatRoomCollection.create({ db: await open() });
        for (const column of ['name', 'description', 'topic']) {
          for (const text of TEXTS) {
            const room = await rooms.create({
              tenantId: TENANT,
              name: column === 'name' ? text : 'room',
              [column]: text,
              createdByProfileId: AUTHOR,
              slug: `${column}-${TEXTS.indexOf(text)}`,
            });
            await room.save();
          }
        }
        for (const [query, expected] of CASES) {
          const found = await rooms.search(query);
          const matched = found.map((room) =>
            [room.name, room.description, room.topic].find((value) =>
              TEXTS.includes(value as string),
            ),
          );
          expect([...new Set(matched)].sort(), query).toEqual(expected);
          expect(found, query).toHaveLength(expected.length * 3);
        }
      });

      it('matches message content literally', async () => {
        const messages = await ChatMessageCollection.create({
          db: await open(),
        });
        const roomId = '2b3c4d5e-6f7a-4b2c-8d3e-4f5a6b7c8d9e';
        for (const [index, content] of TEXTS.entries()) {
          const message = await messages.create({
            tenantId: TENANT,
            roomId,
            senderProfileId: AUTHOR,
            content,
            slug: `message-${index}`,
          });
          await message.save();
        }
        for (const [query, expected] of CASES) {
          const found = await messages.search({ tenantId: TENANT, query });
          expect(found.map((m) => m.content).sort(), query).toEqual(expected);
        }
      });
    },
  );
}
