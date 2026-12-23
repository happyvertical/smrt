/** A list changed in chat keeps its records, and can be changed again. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAssistantTurnStream } from '@happyvertical/smrt-chat/assistant-turn';
import { ObjectRegistry } from '@happyvertical/smrt-core';
import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  type App,
  application,
  compileFixture,
  type Fixture,
  selectTemplate,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

let root: string;
let fixture: Fixture;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-list-edits-')));
  fixture = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

it('keeps a list whole while chat adds fields to it', async () => {
  const target = { id: 'scripted', label: 'Scripted', kind: 'managed' };
  const status = { target, readiness: { state: 'ready' as const } };
  const replies: { name: string; arguments: string }[] = [];
  /** Every tool result the model was shown. */
  const shown: string[] = [];
  const provider = {
    target,
    status: async () => status,
    complete: async () => ({ text: 'Done.' }),
    chat: async ({
      messages,
    }: {
      messages: { role: string; content: string }[];
    }) => {
      const last = messages.at(-1);
      if (last?.role === 'tool') shown.push(last.content);
      const call = replies.shift();
      return {
        text: call ? '' : 'Done.',
        toolCalls: call ? [{ id: randomUUID(), ...call }] : [],
      };
    },
  } as unknown as LocalTextProvider;
  const availability = {
    ...status,
    model: {
      revision: 'one',
      license: { id: 'Apache-2.0', notice: '' },
      expectedBytes: 1,
    },
  };
  const app: App = await application(join(root, 'app'), fixture, {
    configuredAssistant: true,
    managedLocalModel: {
      status: async () => availability,
      activate: async () => availability,
      selected: async () => provider,
      acknowledgeLicense: async () => {},
      install: async () => availability,
      cancel: async () => false,
      stop: async () => {},
    } as never,
  });
  try {
    await selectTemplate(app, 'stock-market');
    const managed = '/api/connect-ai/managed-local-model';
    const { GET, POST } = app.host().managedLocalModel;
    const offered = await (
      await app.request(managed, undefined, true, GET as never)
    ).json();
    const used = await app.request(
      managed,
      {
        action: 'use',
        offer: offered.offer,
        targetId: target.id,
        revision: 'one',
      },
      true,
      POST as never,
    );
    assert.equal(used.status, 200, await used.clone().text());

    const send = async (name: string, args: object) => {
      replies.push({ name, arguments: JSON.stringify(args) });
      const { thread } = await app.dataOf<{ thread: { id: string } }>(
        '/api/assistant/threads',
        { title: 'Lists' },
      );
      const response = await app.request(
        `/api/assistant/threads/${thread.id}/messages`,
        { content: `Please use ${name}`, clientRequestId: randomUUID() },
      );
      assert.equal(response.status, 200, await response.clone().text());
      await readAssistantTurnStream(response, () => {});
    };
    const change = async (name: string, args: object) => {
      await send(name, args);
      const { approvals } = await app.dataOf<{
        approvals: { id: string; status: string }[];
      }>('/api/assistant/approvals');
      const [asked, ...rest] = approvals.filter(
        ({ status }) => status === 'pending',
      );
      assert(asked && !rest.length, `${name} asked for ${approvals.length}`);
      const done = await app.request(
        `/api/assistant/approvals/${asked.id}/decide`,
        { approve: true },
      );
      assert(done.ok, await done.text());
    };
    const find = async (list: string, search: string) => {
      shown.length = 0;
      await send('records_find', { list, search });
      return JSON.parse(shown[0]);
    };
    const addField = (field: string) =>
      change('lists_change', {
        action: 'add_field',
        list: 'Suppliers',
        field,
        kind: 'text',
      });
    const owners = () =>
      [...ObjectRegistry.getAllClasses().keys()].filter((key) =>
        key.endsWith(':Suppliers'),
      );

    await change('lists_change', {
      action: 'add_list',
      newName: 'Suppliers',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Phone', kind: 'text' },
      ],
    });
    await change('suppliers_create', { name: 'Hill Farm', phone: '555-0101' });
    const held = { found: 1, records: [{ name: 'Hill Farm' }] };
    expect(await find('Suppliers', 'Hill Farm')).toMatchObject(held);
    expect((await find('Customers', 'Hill Farm')).note).toContain(
      'found in Suppliers',
    );
    for (const field of ['Region', 'Website']) {
      await addField(field);
      expect(await find('Suppliers', 'Hill Farm')).toMatchObject(held);
      expect(owners()).toHaveLength(1);
      const fields = await (await app.runtime().database()).query(
        "SELECT name FROM pragma_table_info('suppliers')",
      );
      expect(fields.rows.map(({ name }) => name)).toContain(
        field.toLowerCase(),
      );
    }
  } finally {
    await app.close();
  }
});
