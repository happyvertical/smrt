import { createApplicationData, newLocalId } from '@happyvertical/smrt-web';
import { render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import Routes from './Routes.svelte';
import { createService, notes } from './service.js';

it('inspects the installed owner through the web entry and removes its snapshot on denial', async () => {
  const service = createService();
  const client = service.connect();
  const data = createApplicationData(client.scope, {
    live: {
      eventsUrl: '/_events',
      changesUrl: '/_changes',
      tables: { notes: ['notes'] },
      eventSourceFactory: () => null,
      recheckMs: 1000,
      fetchFn: async () => Response.json({ changes: [], cursor: 0 }),
    },
  });
  const shell = render(Routes, {
    props: { data, view: client.view, initial: 'list', inspect: true },
  });
  try {
    await vi.waitFor(() =>
      expect(shell.getByText('1', { selector: 'output' })).toBeTruthy(),
    );
    shell.getByRole('button', { name: 'Refresh diagnostics' }).click();
    flushSync();
    expect(shell.getByRole('heading', { name: 'notes.summary' })).toBeTruthy();
    expect(shell.getByText('network')).toBeTruthy();
    expect(shell.container.textContent).not.toMatch(/ann|north|home|First/);
    service.revoke('one');
    await vi.waitFor(() => expect(shell.getByText('denied')).toBeTruthy(), {
      timeout: 3000,
    });
    expect(shell.queryByText('notes.summary')).toBeNull();
    expect(shell.getByText('Diagnostics unavailable')).toBeTruthy();
    expect(client.reads.at(-1)?.kind).toBe('denied');
  } finally {
    shell.unmount();
    await data.dispose();
    service.close();
  }
});

function setup() {
  const service = createService();
  const client = service.connect();
  const data = createApplicationData(client.scope);
  const collection = data.collection(notes, { fetchFn: client.fetchFn });
  let shell: ReturnType<typeof render> | undefined;

  async function navigate(screen: 'list' | 'detail', expected: string) {
    const start = performance.now();
    if (!shell) {
      shell = render(Routes, {
        props: { data, view: client.view, initial: screen },
      });
    } else {
      shell
        .getByRole('button', { name: screen === 'list' ? 'List' : 'Detail' })
        .click();
    }
    await expectContent(expected);
    return performance.now() - start;
  }

  async function expectContent(expected: string) {
    await vi.waitFor(
      () => {
        flushSync();
        expect(shell?.getByRole('status').textContent?.trim()).toBe(expected);
      },
      { interval: 1 },
    );
  }

  async function close() {
    shell?.unmount();
    await data.dispose();
    service.close();
  }

  return { service, client, data, collection, navigate, expectContent, close };
}

it('admits each route, reuses exact representations and refreshes after CRUD and resume', async () => {
  const { service, client, data, collection, navigate, expectContent, close } =
    setup();
  try {
    const coldMs = await navigate('list', '1');
    const repeatMs = await navigate('detail', 'First');
    const original = client.read('home');
    if (original.kind !== 'data') throw new Error('Missing initial summary');
    expect(client.reads).toEqual([
      { revision: undefined, kind: 'data' },
      { revision: original.revision, kind: 'unchanged' },
    ]);
    console.info('Local navigation to usable content', {
      coldMs,
      repeatMs,
      requests: client.reads.length,
    });

    await collection.preload();
    expect(collection.toArray).toEqual(service.rows('home'));
    await collection.insert({ id: newLocalId(), title: 'Second' }).isPersisted
      .promise;
    await expectContent('Second');
    expect(collection.toArray).toEqual(service.rows('home'));
    const added = service.rows('home').find((row) => row.title === 'Second');
    if (!added) throw new Error('Missing persisted note');
    await collection.update(added.id, { title: 'Edited' }).isPersisted.promise;
    await expectContent('Edited');
    expect(service.rows('home')).toEqual([
      { id: '1', title: 'First' },
      { id: added.id, title: 'Edited' },
    ]);
    await collection.delete(added.id).isPersisted.promise;
    await expectContent('First');
    expect(service.rows('home')).toEqual([{ id: '1', title: 'First' }]);
    expect(collection.toArray).toEqual(service.rows('home'));
    expect(client.requests.filter((method) => method !== 'GET')).toEqual([
      'POST',
      'PUT',
      'DELETE',
    ]);

    data.resume();
    await vi.waitFor(() => expect(client.reads).toHaveLength(6));
    await expectContent('First');
    expect(client.reads.slice(2)).toEqual(
      Array.from({ length: 4 }, () => ({
        revision: undefined,
        kind: 'data',
      })),
    );
  } finally {
    await close();
  }
});

it('rechecks a protected seed, stable revisions and live session access', async () => {
  const { service, client, data, navigate, expectContent, close } = setup();
  try {
    const seed = client.read('home');
    if (seed.kind !== 'data') throw new Error('Missing initial summary');
    data.seed(client.view, 'home', {
      value: seed.value,
      revision: seed.revision,
      scope: client.scope,
      name: client.view.name,
      version: client.view.version,
    });
    await navigate('detail', 'First');
    expect(client.reads).toEqual([
      { revision: seed.revision, kind: 'unchanged' },
    ]);

    // A second signed request bypasses the local invalidation path.
    const write = await service.connect().fetchFn('/api/v1/notes', {
      method: 'POST',
      body: JSON.stringify({ title: 'External' }),
    });
    expect(write.ok).toBe(true);
    await navigate('list', '2');
    expect(client.reads.at(-1)).toEqual({
      revision: seed.revision,
      kind: 'data',
    });
    const current = client.read('home');
    if (current.kind !== 'data') throw new Error('Missing updated summary');
    service.revoke('one');
    await navigate('detail', 'denied');
    expect(client.reads.at(-1)).toEqual({
      revision: current.revision,
      kind: 'denied',
    });
    expect(service.rows('home')).toEqual([
      { id: '1', title: 'First' },
      { id: '4', title: 'External' },
    ]);
  } finally {
    await close();
  }
});

it.each([
  ['different owner', 'two', 'home'],
  ['different tenant', 'three', 'home'],
  ['different learner', 'four', 'home'],
  ['different target', 'one', 'other'],
])('refuses a %s even with the matching revision', async (_, session, folder) => {
  const service = createService();
  const client = service.connect(session, folder);
  const data = createApplicationData(client.scope);
  try {
    const before = service.rows(folder);
    const authorized = service
      .connect(folder === 'other' ? 'two' : 'one')
      .read(folder);
    if (authorized.kind !== 'data')
      throw new Error('Missing authorized projection');
    expect(client.read(folder, authorized.revision)).toEqual({
      kind: 'denied',
    });
    const denied = await client.fetchFn('/api/v1/notes', {
      method: 'POST',
      body: JSON.stringify({ title: 'Forbidden' }),
    });
    expect(denied.status).toBe(403);
    const handle = data.open(client.view, folder);
    await vi.waitFor(() => expect(handle.state.status).toBe('denied'));
    expect(handle.state.value).toBeUndefined();
    expect(service.rows(folder)).toEqual(before);
  } finally {
    await data.dispose();
    service.close();
  }
});

it('revokes the scope on a forbidden write and preserves authoritative rows', async () => {
  const { service, client, collection, navigate, expectContent, close } =
    setup();
  try {
    await collection.preload();
    await navigate('list', '1');
    const before = service.rows('home');
    service.revoke('one');
    await expect(
      collection.update('1', { title: 'Forbidden' }).isPersisted.promise,
    ).rejects.toThrow();
    await expectContent('denied');
    expect(client.requests.at(-1)).toBe('PUT');
    expect(service.rows('home')).toEqual(before);
    await vi.waitFor(() => expect(collection.toArray).toEqual([]));
  } finally {
    await close();
  }
});
