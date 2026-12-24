// `HostOptions.admitWrite` (#4810): the host asks before every operation that
// may change the live app, never for a read, and never on a draft.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hostOwner } from '../test/engine-principal.ts';
import { AppHost, MemoryVersionStore } from './index.ts';

const root = mkdtempSync(join(tmpdir(), 'engine-admit-'));
const OK = { author: 't', approved: true };
const refusal = new Error('read-only here');
let host: AppHost;
let open = true;
let asked = 0;
let id = '';
const me = () => hostOwner(host);

beforeAll(async () => {
  host = await AppHost.open(join(root, 'user-app'), {
    store: new MemoryVersionStore(),
    admitWrite: async () => {
      asked += 1;
      if (!open) throw refusal;
    },
  });
  await host.execute(
    me(),
    { type: 'defineModel', name: 'Chore', fields: { title: { type: 'text' } } },
    OK,
  );
  await host.execute(
    me(),
    {
      type: 'addMethod',
      model: 'Chore',
      name: 'hello',
      method: { description: 'hi', code: 'return 1;' },
    },
    OK,
  );
  id = String((await host.create(me(), 'Chore', { title: 'a' })).id);
});
beforeEach(() => {
  open = true;
  asked = 0;
});
afterAll(async () => {
  await host.close();
  rmSync(root, { recursive: true, force: true });
});

const titles = async (of = host) =>
  (await of.list(hostOwner(of), 'Chore')).map((row) => row.title);

describe('admitWrite', () => {
  const route = '/api/chores';
  const writes: [string, () => Promise<unknown>][] = [
    ['create', () => host.create(me(), 'Chore', { title: 'b' })],
    ['update', () => host.update(me(), 'Chore', id, { title: 'b' })],
    ['remove', () => host.remove(me(), 'Chore', id)],
    ['a tool', () => host.callAppTool(me(), 'chore_create', { title: 'b' })],
    [
      'an approved delete tool',
      () => host.callAppTool(me(), 'chore_delete', { id }, { approved: true }),
    ],
    [
      'REST',
      () =>
        host.rest(me(), {
          method: 'POST',
          url: route,
          body: JSON.stringify({ title: 'b' }),
        }),
    ],
    ['a method', () => host.runMethod(me(), 'Chore', id, 'hello', {})],
    [
      'a structural change',
      () =>
        host.execute(
          me(),
          {
            type: 'addField',
            model: 'Chore',
            field: 'more',
            definition: { type: 'text' },
          } as never,
          OK,
        ),
    ],
    ['an undo', () => host.execute(me(), { type: 'undo' }, OK)],
  ];

  it.each(
    writes,
  )('refuses %s with the given error and changes nothing', async (_name, write) => {
    open = false;
    const { version } = host;
    await expect(write()).rejects.toBe(refusal);
    expect(asked).toBe(1);
    expect(host.version).toBe(version);
    expect(await titles()).toEqual(['a']);
  });

  it('never asks for a read', async () => {
    open = false;
    expect(await titles()).toEqual(['a']);
    await host.get(me(), 'Chore', id);
    await host.callAppTool(me(), 'chore_list', {});
    await host.callAppTool(me(), 'chore_get', { id });
    await host.appTools(me());
    await host.rest(me(), { method: 'GET', url: route });
    await host.execute(me(), { type: 'exportTemplate' }, { author: 't' });
    expect(asked).toBe(0);
  });

  it('leaves a draft alone and asks again when it is published', async () => {
    open = false;
    const draft = await host.forkDraft(me(), join(root, 'user-app-draft'), {
      store: new MemoryVersionStore(),
    });
    await draft.execute(
      hostOwner(draft),
      {
        type: 'defineModel',
        name: 'Errand',
        fields: { what: { type: 'text' } },
      },
      { author: 't' },
    );
    await draft.create(hostOwner(draft), 'Chore', { title: 'draft' });
    expect(asked).toBe(0);
    const { digest } = await host.previewPublish(draft);
    const publish = () =>
      host.publishDraft(me(), draft, { ...OK, expect: digest });
    await expect(publish()).rejects.toBe(refusal);
    expect(host.def.models.Errand).toBeUndefined();
    open = true;
    await publish();
    expect(host.def.models.Errand).toBeDefined();
  });
});
