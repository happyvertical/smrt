import 'fake-indexeddb/auto';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  createShellConnections,
  createShellOutbox,
  resolveShellCapabilities,
  type ShellAdmission,
  type ShellConnection,
  type ShellConnectionOptions,
  type ShellConnectionState,
} from './index.js';

const north = {
  id: 'north',
  target: 'cloud',
  installation: 'server',
  principal: 'reporter',
  tenant: 'town',
} as const;
const south = { ...north, id: 'south', tenant: 'school' };
const local = {
  ...north,
  id: 'only',
  target: 'local',
  installation: 'this-device',
  tenant: 'default',
} as const;
const paired = {
  ...north,
  id: 'desk',
  target: 'paired',
  installation: 'computer',
} as const;
const app = 'notebook';
const capabilities = resolveShellCapabilities({
  preset: 'local-and-cloud',
  paired: true,
});
const service = {
  load: vi.fn(async () => ({ kind: 'data', value: 'local' }) as const),
};

function grant(connection: ShellConnection): ShellAdmission {
  const { target, installation, tenant, principal } = connection;
  const scope = {
    app,
    server: installation,
    tenant,
    principal,
    contract: 'v1',
    authorization: 'admission',
  };
  return target === 'local'
    ? { target, scope: { ...scope, mode: 'local' }, service }
    : { target, scope: { ...scope, mode: 'hosted' } };
}

function shell(overrides: Partial<ShellConnectionOptions> = {}) {
  const owner = createShellConnections({
    app,
    capabilities,
    connections: [north, south, local, paired],
    authorize: async (connection) => grant(connection),
    signOut: async () => {},
    ...overrides,
  });
  onTestFinished(() => owner.dispose());
  return owner;
}

function activeOwner(sessions: ReturnType<typeof shell>) {
  if (!sessions.owner) throw new Error('Missing admitted owner');
  return sessions.owner;
}

const view = {
  name: 'notebook.entry',
  version: '1',
  policy: 'protected',
  dependencies: ['entries'],
  parseParams: (value: unknown) => String(value),
  parseResult: (value: unknown) => String(value),
  load: vi.fn(async () => ({ kind: 'data', value: 'hosted' }) as const),
} as const;

it('restores the sole local tenant without cloud login and dispatches to the local service', async () => {
  const sessions = shell({
    connections: [local],
    capabilities: resolveShellCapabilities({ preset: 'standalone' }),
  });
  expect(await sessions.restore()).toBe(true);
  const page = activeOwner(sessions).open(view, '1');
  await page.refresh();
  expect(page.state.value).toBe('local');
  expect(service.load).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: expect.objectContaining({
        execution: local.installation,
        actor: local.principal,
        tenant: local.tenant,
      }),
    }),
  );
  expect(view.load).not.toHaveBeenCalled();
  await sessions.dispose();
  expect(page.state.value).toBeUndefined();
});

it('only restores an explicit known remote selection and rotates owners across tenant and target changes', async () => {
  const authorize = vi.fn(async (connection: ShellConnection) =>
    grant(connection),
  );
  const sessions = shell({ authorize });
  expect(await sessions.restore()).toBe(false);
  expect(await sessions.restore('removed')).toBe(false);
  expect(await shell({ connections: [north], authorize }).restore()).toBe(
    false,
  );
  expect(authorize).not.toHaveBeenCalled();
  expect(await sessions.restore(north.id)).toBe(true);
  const previous = activeOwner(sessions);
  const page = previous.open(view, '1');
  await page.refresh();
  expect(page.state.value).toBe('hosted');
  const switched = sessions.select(south.id);
  expect(previous.status).toBe('disposed');
  expect(page.state.value).toBeUndefined();
  expect(sessions.owner).toBeUndefined();
  expect(await switched).toBe(true);
  expect(activeOwner(sessions).scope.tenant).toBe(south.tenant);
  sessions.expire(previous);
  expect(sessions.state.status).toBe('active');
  expect(await sessions.select(paired.id)).toBe(true);
  expect(activeOwner(sessions).scope.mode).toBe('hosted');
  expect(sessions.state.connection).toEqual(paired);
});

it('snapshots host choices, rejects unsupported targets, duplicates, credentials and accessor properties', () => {
  const choice = { ...north };
  const sessions = shell({ connections: [choice] });
  Object.assign(choice, { tenant: 'attacker' });
  expect(sessions.connections[0].tenant).toBe(north.tenant);
  expect(Object.isFrozen(sessions.connections[0])).toBe(true);
  expect(() => shell({ connections: [north, north] })).toThrow();
  expect(() =>
    shell({ capabilities: resolveShellCapabilities({ preset: 'standalone' }) }),
  ).toThrow();
  for (const entry of [
    { ...north, token: 'credential' },
    { ...north, target: 'unknown' },
    { ...north, tenant: '  ' },
    {
      ...north,
      get principal() {
        throw new Error('should not run');
      },
    },
  ]) {
    expect(() => shell({ connections: [entry as ShellConnection] })).toThrow(
      TypeError,
    );
  }
});

it.each([
  { app: 'other' },
  { tenant: south.tenant },
  { principal: 'other' },
  { server: 'other' },
  { mode: 'local' },
  { authorization: '' },
  { contract: '' },
  { token: 'secret' },
])('denies a mismatched or malformed host scope %j', async (patch) => {
  const sessions = shell({
    authorize: async (connection) => {
      const admission = grant(connection);
      return {
        ...admission,
        scope: { ...admission.scope, ...patch },
      } as ShellAdmission;
    },
  });
  expect(await sessions.select(north.id)).toBe(false);
  expect(sessions.state).toEqual({ status: 'denied', connection: north });
  expect(sessions.owner).toBeUndefined();
});

it('rejects denied, expired, misrouted and failed admissions without disclosing host errors', async () => {
  const authorize = vi
    .fn<ShellConnectionOptions['authorize']>()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ ...grant(north), expiresAt: Date.now() - 1 })
    .mockResolvedValueOnce({ target: 'paired', scope: grant(north).scope })
    .mockRejectedValueOnce(new Error('private credential'))
    .mockResolvedValueOnce(grant(north));
  const sessions = shell({ authorize });
  for (let attempt = 0; attempt < 4; attempt++) {
    expect(await sessions.select(north.id)).toBe(false);
    expect(sessions.state).toEqual({ status: 'denied', connection: north });
    expect(sessions.owner).toBeUndefined();
  }
  expect(await sessions.resume()).toBe(true);
  const owner = activeOwner(sessions);
  const page = owner.open(
    { ...view, load: async () => ({ kind: 'denied' }) },
    '1',
  );
  await page.refresh();
  expect(owner.status).toBe('denied');
  expect(sessions.owner).toBeUndefined();
  expect(sessions.state.status).toBe('denied');
});

it('rechecks a live host admission on reconnect, wake and expiration', async () => {
  vi.useFakeTimers();
  try {
    const authorize = vi.fn(async (connection: ShellConnection) => ({
      ...grant(connection),
      expiresAt: Date.now() + 2000,
    }));
    const sessions = shell({ authorize });
    expect(await sessions.select(north.id)).toBe(true);
    const initial = activeOwner(sessions);
    expect(await sessions.resume()).toBe(true);
    expect(initial.status).toBe('disposed');
    sessions.suspend();
    expect(sessions.state.status).toBe('suspended');
    expect(sessions.owner).toBeUndefined();
    expect(await sessions.resume()).toBe(true);
    const active = activeOwner(sessions);
    vi.advanceTimersByTime(2000);
    expect(active.status).toBe('disposed');
    expect(sessions.state.status).toBe('denied');
    expect(await sessions.resume()).toBe(true);
    expect(authorize).toHaveBeenCalledTimes(4);
    await sessions.dispose();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('matches only a live owner with the exact app, target, installation, actor, tenant, contract and learner', async () => {
  const sessions = shell({
    authorize: async (connection) => {
      const admission = grant(connection);
      return {
        ...admission,
        scope: { ...admission.scope, learner: 'student' },
      };
    },
  });
  const scope = { ...north, app, contract: 'v1', learner: 'student' };
  expect(sessions.matches(scope)).toBe(false);
  await sessions.select(north.id);
  expect(sessions.matches(scope)).toBe(true);
  for (const field of Object.keys(scope))
    expect(sessions.matches({ ...scope, [field]: 'other' })).toBe(false);
  expect(sessions.matches({ ...scope, learner: undefined })).toBe(false);
  sessions.suspend();
  expect(sessions.matches(scope)).toBe(false);
});

it('aborts an obsolete tenant switch and serializes host changes even if cancellation is ignored', async () => {
  let release!: (value: ShellAdmission) => void;
  const pending = new Promise<ShellAdmission>((resolve) => {
    release = resolve;
  });
  const authorize = vi
    .fn<ShellConnectionOptions['authorize']>()
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(grant(south));
  const sessions = shell({ authorize });
  const seen: ShellConnectionState[] = [];
  sessions.subscribe((state) => seen.push(state));
  const a = sessions.select(north.id);
  await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce());
  const b = sessions.select(south.id);
  expect(authorize.mock.calls[0][1].aborted).toBe(true);
  expect(authorize).toHaveBeenCalledOnce();
  release(grant(north));
  expect(await a).toBe(false);
  expect(await b).toBe(true);
  expect(seen.map(({ status }) => status)).toEqual([
    'idle',
    'connecting',
    'connecting',
    'active',
  ]);
  expect(seen.at(-1)).toBe(sessions.state);
  expect(activeOwner(sessions).scope.tenant).toBe(south.tenant);
});

it('fails closed during host sign-out, including cancellation, failure, retry and stale callbacks', async () => {
  const signOut = vi
    .fn<ShellConnectionOptions['signOut']>()
    .mockRejectedValueOnce(new Error('private'))
    .mockResolvedValue(undefined);
  const sessions = shell({ signOut });
  await sessions.select(north.id);
  const previous = activeOwner(sessions);
  const signedOut = sessions.signOut();
  expect(sessions.owner).toBeUndefined();
  expect(previous.status).toBe('disposed');
  expect(sessions.signOut()).toBe(signedOut);
  expect(await sessions.select(south.id)).toBe(false);
  await expect(signedOut).rejects.toThrow('Shell sign-out failed');
  expect(sessions.state).toEqual({ status: 'denied', connection: north });
  await sessions.signOut();
  expect(signOut).toHaveBeenCalledTimes(2);
  expect(await sessions.resume()).toBe(false);
  await sessions.dispose();
  sessions.expire(previous);
  expect(await sessions.select(south.id)).toBe(false);
  expect(sessions.state.status).toBe('disposed');
});

it('does not publish a stale active connection after a synchronous host teardown', async () => {
  const sessions = shell();
  const seen: ShellConnectionState[] = [];
  sessions.subscribe((state) => {
    if (state.status === 'active') void sessions.dispose();
  });
  sessions.subscribe((state) => seen.push(state));
  expect(await sessions.select(north.id)).toBe(false);
  expect(seen.map(({ status }) => status)).toEqual([
    'idle',
    'connecting',
    'disposed',
  ]);
  expect(sessions.owner).toBeUndefined();
});

it('waits for async cleanup before admitting a replacement owner', async () => {
  const authorize = vi.fn(async (connection: ShellConnection) =>
    grant(connection),
  );
  const sessions = shell({ authorize });
  await sessions.select(north.id);
  let release!: () => void;
  const cleanup = new Promise<void>((resolve) => {
    release = resolve;
  });
  activeOwner(sessions).onDispose(() => cleanup);
  const resumed = sessions.resume();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(authorize).toHaveBeenCalledTimes(1);
  expect(sessions.owner).toBeUndefined();
  release();
  expect(await resumed).toBe(true);
  expect(authorize).toHaveBeenCalledTimes(2);
});

it('reopens the same durable namespace on resume without dropping unpublished drafts', async () => {
  const sessions = shell({
    capabilities: resolveShellCapabilities({ preset: 'offline-capable' }),
    connections: [north],
  });
  await sessions.select(north.id);
  const scope = { ...north, app, contract: 'v1', destination: 'editor' };
  const transport = vi.fn(async () => ({ status: 'conflict' }) as const);
  function mount() {
    const owner = activeOwner(sessions);
    const queue = createShellOutbox({
      scope,
      authorize: async () =>
        owner === sessions.owner && sessions.matches(scope) ? scope : undefined,
      transport,
    });
    owner.onDispose(() => queue.dispose());
    return queue;
  }
  const original = mount();
  const itemId = await original.save({
    payload: { note: 'unpublished' },
    attachments: ['photograph'],
  });
  expect(await sessions.resume()).toBe(true);
  const next = mount();
  expect(await next.snapshot()).toMatchObject([
    { itemId, state: 'draft', attachments: ['photograph'] },
  ]);
  expect(transport).not.toHaveBeenCalled();
  await expect(original.snapshot()).rejects.toThrow();
});

it('does not let a delayed sign-in complete during sign-out', async () => {
  let finish!: (value: ShellAdmission) => void;
  const authorize = vi.fn(
    () =>
      new Promise<ShellAdmission>((resolve) => {
        finish = resolve;
      }),
  );
  const signOut = vi.fn(async () => {});
  const sessions = shell({ authorize, signOut });
  const admission = sessions.select(north.id);
  await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce());
  const signedOut = sessions.signOut();
  finish(grant(north));
  expect(await admission).toBe(false);
  await signedOut;
  expect(sessions.owner).toBeUndefined();
  expect(signOut).toHaveBeenCalledWith(north);
  expect(sessions.state.status).toBe('idle');
});
