import type { MobileSessionBootstrap } from '@happyvertical/smrt-mobile-contract';
import {
  createBearerFetch,
  isBearerAuthPausedError,
} from '@happyvertical/smrt-web/bearer';
import {
  CLOUD_CONNECTION_ID,
  type ConnectedActorScope,
  ConnectedAppError,
  type ConnectedAppOptions,
  type ConnectedAppRuntime,
  type ConnectedAppSnapshot,
  type ConnectedAppStatus,
  type ConnectedOperation,
  type ConnectedRequestOptions,
  type DesktopConnectionPairing,
  MOBILE_CONNECTION_PATH,
  type MobileConnectionDocument,
  type PendingConnectedOperation,
  type SavedAppConnection,
} from './connections-contract.js';

const SESSION_PATH = '/api/mobile/session';
const CONNECTIONS_KEY = 'mobile_connections_v1';
const CONNECTION_ID = /^(?:cloud|[0-9a-f-]{36})$/u;
const REPLAY_KEY = /^[a-zA-Z0-9._-]{1,128}$/u;
const DESKTOP_PIN = /^[A-Za-z0-9_-]{43}$/u;
const TOKEN = /^[\x21-\x7e]{1,4096}$/u;
const IDENTIFIER = /^[\x21-\x7e]{1,256}$/u;
const MAX_CONNECTIONS = 16;

type Operation = ConnectedOperation & {
  method: NonNullable<ConnectedOperation['method']>;
};

interface SavedState {
  selectedId: string | null;
  connections: SavedAppConnection[];
}

interface StoredActor {
  scope: ConnectedActorScope;
  accessToken?: string;
  expiresAt?: string;
}

interface Context {
  connection: SavedAppConnection;
  signal: AbortSignal;
  paired?: DesktopConnectionPairing;
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ConnectedAppError('invalid-response');
  }
  return value as Record<string, unknown>;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER.test(value);
}

function token(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value);
}

function httpsOrigin(raw: string): string {
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin.length > 512 ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash ||
    raw.includes('\\')
  ) {
    throw new TypeError(
      'Enter an HTTPS server origin without credentials or a path.',
    );
  }
  return parsed.origin;
}

function apiPath(path: string): string {
  if (!/^\/api\/mobile\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/u.test(path)) {
    throw new TypeError('Register a fixed /api/mobile/ route.');
  }
  return path;
}

function pairing(value: unknown): DesktopConnectionPairing {
  const data = object(value);
  if (
    !identifier(data.pairingId) ||
    typeof data.pin !== 'string' ||
    !DESKTOP_PIN.test(data.pin)
  ) {
    throw new ConnectedAppError('invalid-response');
  }
  return { pairingId: data.pairingId, pin: data.pin };
}

function restore(raw: string | null): SavedState {
  if (raw === null) return { connections: [], selectedId: null };
  const data = object(JSON.parse(raw));
  if (
    !Array.isArray(data.connections) ||
    data.connections.length > MAX_CONNECTIONS
  ) {
    throw new ConnectedAppError('invalid-response');
  }
  const connections = data.connections.map((value): SavedAppConnection => {
    const { id, kind, origin, serverId, desktopPin } = object(value);
    if (
      typeof id !== 'string' ||
      !CONNECTION_ID.test(id) ||
      (kind !== 'cloud' && kind !== 'self-hosted' && kind !== 'desktop') ||
      (kind === 'cloud') !== (id === CLOUD_CONNECTION_ID) ||
      (kind !== 'desktop' &&
        (typeof origin !== 'string' || httpsOrigin(origin) !== origin)) ||
      (kind === 'desktop' && origin !== undefined) ||
      (serverId !== undefined && !identifier(serverId)) ||
      (desktopPin !== undefined &&
        (kind !== 'desktop' ||
          typeof desktopPin !== 'string' ||
          !DESKTOP_PIN.test(desktopPin)))
    ) {
      throw new ConnectedAppError('invalid-response');
    }
    return {
      id,
      kind,
      origin: origin as string | undefined,
      serverId,
      desktopPin,
    };
  });
  if (new Set(connections.map(({ id }) => id)).size !== connections.length) {
    throw new ConnectedAppError('invalid-response');
  }
  const selectedId =
    connections.find(({ id }) => id === data.selectedId)?.id ?? null;
  return { connections, selectedId };
}

function sameScope(a: ConnectedActorScope, b: ConnectedActorScope): boolean {
  return (
    a.connectionId === b.connectionId &&
    a.serverId === b.serverId &&
    a.userId === b.userId &&
    a.tenantId === b.tenantId
  );
}

function sessionScope(
  session: unknown,
  connectionId: string,
  serverId: string,
): ConnectedActorScope {
  const data = object(session);
  const userId = object(data.user).id;
  const tenantId =
    data.activeTenant == null ? null : object(data.activeTenant).id;
  if (!identifier(userId) || (tenantId !== null && !identifier(tenantId))) {
    throw new ConnectedAppError('invalid-response');
  }
  return { connectionId, serverId, userId, tenantId };
}

async function json(response: Response): Promise<unknown> {
  if (
    !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/iu.test(
      response.headers.get('content-type') ?? '',
    )
  ) {
    throw new ConnectedAppError('invalid-response', response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new ConnectedAppError('invalid-response', response.status);
  }
}

function requireSuccess(response: Response): void {
  if (response.ok) return;
  if (response.status === 401) throw new ConnectedAppError('signed-out', 401);
  if (response.status === 403) throw new ConnectedAppError('forbidden', 403);
  if (response.status >= 500)
    throw new ConnectedAppError('offline', response.status);
  throw new ConnectedAppError('operation-failed', response.status);
}

/** Open the selected connection's saved state. Call reconnect to contact it. */
export async function createConnectedAppRuntime(
  options: ConnectedAppOptions,
): Promise<ConnectedAppRuntime> {
  const { store, desktop } = options;
  if (
    store.backend !== 'native' &&
    !(options.allowTestStorage && store.backend === 'memory')
  ) {
    throw new TypeError('Connected apps require a native secure token store.');
  }
  const { product, apiVersion, signInPath } = options;
  const timeoutMs = options.requestTimeoutMs ?? 20_000;
  if (
    !identifier(product) ||
    !Number.isSafeInteger(apiVersion) ||
    apiVersion < 1 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 120_000
  ) {
    throw new TypeError('Invalid mobile product, API version or timeout.');
  }
  if (signInPath) apiPath(signInPath);
  const requiredCapabilities = [...(options.requiredCapabilities ?? [])];
  const operations = new Map<string, Operation>();
  for (const [name, definition] of Object.entries(options.operations)) {
    const path = apiPath(definition.path);
    const method = definition.method ?? 'GET';
    if (
      !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ||
      [
        MOBILE_CONNECTION_PATH,
        SESSION_PATH,
        '/api/mobile/pair',
        signInPath,
      ].includes(path) ||
      path.startsWith('/api/mobile/auth/') ||
      (method === 'GET' && definition.idempotent)
    ) {
      throw new TypeError('Invalid app operation registration.');
    }
    operations.set(name, { ...definition, path, method });
  }
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  let state = restore(await store.get(CONNECTIONS_KEY));
  if (options.cloud) {
    const origin = httpsOrigin(options.cloud.origin);
    const previous = state.connections.find(
      ({ id }) => id === CLOUD_CONNECTION_ID,
    );
    if (
      options.cloud.serverId !== undefined &&
      !identifier(options.cloud.serverId)
    ) {
      throw new TypeError('Invalid configured cloud server identity.');
    }
    const updated: SavedAppConnection = {
      id: CLOUD_CONNECTION_ID,
      kind: 'cloud',
      origin,
      serverId:
        options.cloud.serverId ??
        (previous?.origin === origin ? previous.serverId : undefined),
    };
    if (
      previous &&
      (previous.origin !== origin || previous.serverId !== updated.serverId)
    ) {
      await store.remove('mobile_actor.cloud');
    }
    state.connections = [
      ...state.connections.filter(({ id }) => id !== updated.id),
      updated,
    ];
    if (state.connections.length > MAX_CONNECTIONS)
      throw new RangeError('Connection limit exceeded.');
  } else {
    state.connections = state.connections.filter(
      ({ kind }) => kind !== 'cloud',
    );
    if (state.selectedId === CLOUD_CONNECTION_ID) state.selectedId = null;
  }

  let status: ConnectedAppStatus = state.selectedId
    ? 'checking'
    : 'disconnected';
  let scope: ConnectedActorScope | null = null;
  let session: MobileSessionBootstrap | null = null;
  let controller = new AbortController();
  let writes: Promise<unknown> = Promise.resolve();
  const listeners = new Set<(value: ConnectedAppSnapshot) => void>();
  const actorKey = (id: string) => `mobile_actor.${id}`;
  const pairKey = (id: string) => `mobile_desktop.${id}`;

  function snapshot(): ConnectedAppSnapshot {
    return structuredClone({ ...state, status, scope, session });
  }

  function publish(
    next: ConnectedAppStatus,
    actor?: ConnectedActorScope,
    data?: MobileSessionBootstrap,
  ): void {
    scope = actor ?? null;
    session = data ?? null;
    status = next;
    for (const listener of listeners) listener(snapshot());
  }

  function selectSignal(): AbortSignal {
    controller.abort();
    controller = new AbortController();
    return controller.signal;
  }

  function context(signal: AbortSignal = controller.signal): Context {
    assertActive(signal);
    const connection = state.connections.find(
      ({ id }) => id === state.selectedId,
    );
    if (!connection) throw new ConnectedAppError('superseded');
    return { connection, signal };
  }

  function assertActive(signal: AbortSignal): void {
    if (signal.aborted) throw new ConnectedAppError('superseded');
  }

  function serialize<T>(write: () => Promise<T>): Promise<T> {
    const next = writes.then(write);
    writes = next.catch(() => {});
    return next;
  }

  async function persist(next: SavedState): Promise<void> {
    await store.set(JSON.stringify(next), CONNECTIONS_KEY);
    state = next;
  }

  async function currentActor(id: string): Promise<StoredActor | null> {
    const raw = await store.get(actorKey(id));
    if (!raw) return null;
    const actor = JSON.parse(raw) as StoredActor;
    if (actor.scope.connectionId !== id)
      throw new ConnectedAppError('incompatible');
    return actor;
  }

  async function request(
    ctx: Context,
    path: string,
    init: RequestInit = {},
    accessToken?: string,
  ): Promise<Response> {
    assertActive(ctx.signal);
    const signal = AbortSignal.any([
      ctx.signal,
      AbortSignal.timeout(timeoutMs),
    ]);
    const requestInit: RequestInit = {
      ...init,
      signal,
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    };
    let response: Response;
    try {
      if (ctx.connection.kind === 'desktop') {
        const savedPairing =
          ctx.paired ?? (await readPairing(ctx.connection.id));
        if (!desktop || !savedPairing) throw new ConnectedAppError('revoked');
        assertActive(ctx.signal);
        const descriptor = savedPairing;
        const send = (_url: RequestInfo | URL, init?: RequestInit) => {
          assertActive(ctx.signal);
          return desktop.request(descriptor, path, init ?? requestInit);
        };
        // The native transport owns the phone credential. Inspect its pairing
        // rejection before the web bearer helper maps other 401s to sign-out.
        response = accessToken
          ? await createBearerFetch({
              getToken: () => accessToken,
              fetchFn: async (url, init) => {
                const reply = await send(url, init);
                if (
                  reply.status === 401 &&
                  reply.headers.get('x-smrt-phone-pairing') === 'none'
                ) {
                  throw new ConnectedAppError('revoked', 401);
                }
                return reply;
              },
            })(path, requestInit)
          : await send(path, requestInit);
      } else if (accessToken) {
        response = await createBearerFetch({
          baseUrl: ctx.connection.origin,
          getToken: () => accessToken,
          fetchFn: (url, init) => {
            assertActive(ctx.signal);
            return fetchFn(url, init);
          },
        })(path, requestInit);
      } else {
        response = await fetchFn(
          new URL(path, ctx.connection.origin),
          requestInit,
        );
      }
    } catch (error) {
      assertActive(ctx.signal);
      if (isBearerAuthPausedError(error))
        throw new ConnectedAppError('signed-out', 401);
      if (error instanceof ConnectedAppError) throw error;
      throw new ConnectedAppError('offline');
    }
    assertActive(ctx.signal);
    if (
      response.status === 401 &&
      ctx.connection.kind === 'desktop' &&
      response.headers.get('x-smrt-phone-pairing') === 'none'
    ) {
      throw new ConnectedAppError('revoked', 401);
    }
    if (
      response.redirected ||
      response.type === 'opaqueredirect' ||
      (response.status >= 300 && response.status < 400)
    ) {
      throw new ConnectedAppError('incompatible', response.status);
    }
    return response;
  }

  async function discover(ctx: Context): Promise<MobileConnectionDocument> {
    const response = await request(ctx, MOBILE_CONNECTION_PATH);
    if (response.status >= 500)
      throw new ConnectedAppError('offline', response.status);
    if (!response.ok)
      throw new ConnectedAppError('incompatible', response.status);
    let document: Record<string, unknown>;
    try {
      document = object(await json(response));
    } catch {
      throw new ConnectedAppError('incompatible');
    }
    const { serverId, capabilities } = document;
    if (
      !identifier(serverId) ||
      document.product !== product ||
      document.apiVersion !== apiVersion ||
      !Array.isArray(capabilities) ||
      !capabilities.every(identifier) ||
      !requiredCapabilities.every((needed) => capabilities.includes(needed)) ||
      (ctx.connection.serverId !== undefined &&
        ctx.connection.serverId !== serverId)
    ) {
      throw new ConnectedAppError('incompatible');
    }
    assertActive(ctx.signal);
    return { serverId, product, apiVersion, capabilities };
  }

  async function pinIdentity(ctx: Context, serverId: string): Promise<void> {
    if (ctx.connection.serverId === undefined) {
      await serialize(async () => {
        assertActive(ctx.signal);
        const connections = state.connections.map((entry) =>
          entry.id === ctx.connection.id ? { ...entry, serverId } : entry,
        );
        await persist({ ...state, connections });
      });
      ctx.connection = { ...ctx.connection, serverId };
    }
    assertActive(ctx.signal);
  }

  async function bootstrap(
    ctx: Context,
    serverId: string,
    accessToken: string,
  ): Promise<{
    scope: ConnectedActorScope;
    session: MobileSessionBootstrap;
  }> {
    const response = await request(ctx, SESSION_PATH, {}, accessToken);
    requireSuccess(response);
    const session = await json(response);
    const scope = sessionScope(session, ctx.connection.id, serverId);
    assertActive(ctx.signal);
    return { scope, session: session as MobileSessionBootstrap };
  }

  async function saveActor(ctx: Context, actor: StoredActor): Promise<void> {
    await serialize(async () => {
      assertActive(ctx.signal);
      await store.set(JSON.stringify(actor), actorKey(ctx.connection.id));
    });
    assertActive(ctx.signal);
  }

  async function check(ctx: Context) {
    const document = await discover(ctx);
    await pinIdentity(ctx, document.serverId);
    const actor = await currentActor(ctx.connection.id);
    if (
      !actor?.accessToken ||
      !token(actor.accessToken) ||
      (actor.expiresAt !== undefined &&
        !(Date.parse(actor.expiresAt) > Date.now()))
    ) {
      throw new ConnectedAppError('signed-out');
    }
    if (actor.scope.serverId !== document.serverId) {
      throw new ConnectedAppError('incompatible');
    }
    const result = await bootstrap(ctx, document.serverId, actor.accessToken);
    if (!sameScope(actor.scope, result.scope)) {
      throw new ConnectedAppError('signed-out');
    }
    return { ...result, document, accessToken: actor.accessToken };
  }

  async function readPairing(
    id: string,
  ): Promise<DesktopConnectionPairing | undefined> {
    const raw = await store.get(pairKey(id));
    return raw ? pairing(JSON.parse(raw)) : undefined;
  }

  async function forgetPairing(id: string): Promise<void> {
    const descriptor = await readPairing(id);
    if (desktop && descriptor) await desktop.forget(descriptor);
    await store.remove(pairKey(id));
  }

  async function failure(ctx: Context, error: unknown): Promise<void> {
    assertActive(ctx.signal);
    if (!(error instanceof ConnectedAppError)) throw error;
    if (
      error.code !== 'revoked' &&
      error.code !== 'signed-out' &&
      error.code !== 'incompatible' &&
      error.code !== 'offline' &&
      error.code !== 'invalid-response'
    )
      return;

    const eraseAccess = error.code === 'revoked' || error.code === 'signed-out';
    // Queue erasure before an observer can start another sign-in. Clear the live
    // scope first so concurrent replies cannot appear after an auth rejection.
    const cleanup = eraseAccess
      ? serialize(async () => {
          await store.remove(actorKey(ctx.connection.id));
          if (error.code === 'revoked') await forgetPairing(ctx.connection.id);
        })
      : undefined;
    selectSignal();
    publish(error.code === 'invalid-response' ? 'incompatible' : error.code);
    await cleanup;
  }

  async function reconnect(signal: AbortSignal): Promise<void> {
    if (!state.selectedId) return;
    const ctx = context(signal);
    publish('checking');
    try {
      const current = await check(ctx);
      assertActive(signal);
      publish('connected', current.scope, current.session);
    } catch (error) {
      await failure(ctx, error);
      if (
        !(error instanceof ConnectedAppError) ||
        !['offline', 'incompatible', 'signed-out', 'revoked'].includes(
          error.code,
        )
      ) {
        throw error;
      }
    }
  }

  async function select(id: string, expectedServerId?: string): Promise<void> {
    if (!state.connections.some((entry) => entry.id === id))
      throw new RangeError('Unknown saved connection.');
    const signal = selectSignal();
    publish('checking');
    await serialize(async () => {
      assertActive(signal);
      const entry = state.connections.find((item) => item.id === id);
      if (!entry) throw new RangeError('Unknown saved connection.');
      if (
        entry.serverId &&
        expectedServerId &&
        entry.serverId !== expectedServerId
      ) {
        throw new ConnectedAppError('incompatible');
      }
      const connections =
        expectedServerId && !entry.serverId
          ? state.connections.map((item) =>
              item.id === id ? { ...item, serverId: expectedServerId } : item,
            )
          : state.connections;
      await persist({ connections, selectedId: id });
    });
    assertActive(signal);
    await reconnect(signal);
  }

  async function saveConnection(
    connection: SavedAppConnection,
    savePair?: DesktopConnectionPairing,
  ): Promise<SavedAppConnection> {
    const signal = selectSignal();
    publish('checking');
    await serialize(async () => {
      let previousPair: DesktopConnectionPairing | undefined;
      let pairingChanged = false;
      try {
        assertActive(signal);
        const replacing = state.connections.some(
          (entry) => entry.id === connection.id,
        );
        if (!replacing && state.connections.length >= MAX_CONNECTIONS) {
          throw new RangeError('Connection limit exceeded.');
        }
        if (savePair) {
          previousPair = await readPairing(connection.id);
          // A replacement must sign in again, even when the pin and server ID match.
          await store.remove(actorKey(connection.id));
          await store.set(JSON.stringify(savePair), pairKey(connection.id));
          pairingChanged = true;
        }
        const connections = state.connections.filter(
          (entry) => entry.id !== connection.id,
        );
        await persist({
          connections: [...connections, connection],
          selectedId: connection.id,
        });
      } catch (error) {
        if (savePair) await desktop?.forget(savePair);
        if (pairingChanged) {
          if (previousPair)
            await store.set(
              JSON.stringify(previousPair),
              pairKey(connection.id),
            );
          else await store.remove(pairKey(connection.id));
        }
        throw error;
      }
      if (previousPair && previousPair.pairingId !== savePair?.pairingId) {
        await desktop?.forget(previousPair);
      }
    });
    assertActive(signal);
    await reconnect(signal);
    const saved = state.connections.find((item) => item.id === connection.id);
    if (!saved) throw new ConnectedAppError('superseded');
    return { ...saved };
  }

  function operationOf(name: string): Operation {
    const operation = operations.get(name);
    if (!operation) throw new RangeError('Unknown registered app operation.');
    return operation;
  }

  function bodyFor(operation: Operation, body: unknown): string | undefined {
    if (body !== undefined && operation.method === 'GET') {
      throw new TypeError('GET operation cannot have a body.');
    }
    return body === undefined ? undefined : JSON.stringify(body);
  }

  function connectedScope(): ConnectedActorScope {
    if (scope) return { ...scope };
    if (
      status === 'offline' ||
      status === 'revoked' ||
      status === 'incompatible'
    ) {
      throw new ConnectedAppError(status);
    }
    throw new ConnectedAppError('signed-out');
  }

  async function dispatch(
    operation: Operation,
    expected: ConnectedActorScope,
    path: string,
    init: RequestInit,
    decode: (response: Response) => Promise<unknown>,
  ): Promise<unknown> {
    if (!sameScope(connectedScope(), expected))
      throw new ConnectedAppError('forbidden');
    const ctx = context();
    try {
      const current = await check(ctx);
      if (!sameScope(expected, current.scope))
        throw new ConnectedAppError('signed-out');
      if (
        operation.capability &&
        !current.document.capabilities.includes(operation.capability)
      ) {
        throw new ConnectedAppError('incompatible');
      }
      const response = await request(
        ctx,
        path,
        { ...init, method: operation.method },
        current.accessToken,
      );
      requireSuccess(response);
      const result = await decode(response);
      assertActive(ctx.signal);
      return result;
    } catch (error) {
      await failure(ctx, error);
      throw error;
    }
  }

  function requestOptions(
    operation: Operation,
    {
      query,
      body,
      contentType,
      scope,
      idempotencyKey,
    }: ConnectedRequestOptions,
  ) {
    if (body !== undefined && operation.method === 'GET') {
      throw new TypeError('GET operation cannot have a body.');
    }
    if (
      idempotencyKey !== undefined &&
      (!operation.idempotent || !scope || !REPLAY_KEY.test(idempotencyKey))
    ) {
      throw new ConnectedAppError('forbidden');
    }
    const headers = new Headers();
    if (contentType) headers.set('content-type', contentType);
    if (operation.idempotent)
      headers.set('idempotency-key', idempotencyKey ?? crypto.randomUUID());
    const search = query?.toString();
    return {
      expected: scope ? { ...scope } : connectedScope(),
      path: search ? `${operation.path}?${search}` : operation.path,
      init: { headers, body },
    };
  }

  async function invoke<T>(
    operation: Operation,
    expected: ConnectedActorScope,
    body?: string,
    key?: string,
  ): Promise<T> {
    const { path, init } = requestOptions(operation, {
      body,
      scope: expected,
      contentType: body === undefined ? undefined : 'application/json',
      idempotencyKey: key,
    });
    init.headers.set('accept', 'application/json');
    return (await dispatch(operation, expected, path, init, async (response) =>
      response.status === 204 ? undefined : json(response),
    )) as T;
  }

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
    async probeHost(raw) {
      return discover({
        connection: {
          id: 'probe',
          kind: 'self-hosted',
          origin: httpsOrigin(raw),
        },
        signal: controller.signal,
      });
    },
    async addHost(raw, expectedServerId) {
      const origin = httpsOrigin(raw);
      if (expectedServerId !== undefined && !identifier(expectedServerId)) {
        throw new TypeError('Invalid confirmed server identity.');
      }
      const existing = state.connections.find(
        (entry) => entry.origin === origin,
      );
      if (existing) {
        if (
          expectedServerId &&
          existing.serverId &&
          expectedServerId !== existing.serverId
        ) {
          throw new ConnectedAppError('incompatible');
        }
        await select(existing.id, expectedServerId);
        const saved = state.connections.find((item) => item.id === existing.id);
        if (!saved) throw new ConnectedAppError('superseded');
        return { ...saved };
      }
      const connection: SavedAppConnection = {
        id: crypto.randomUUID(),
        kind: 'self-hosted',
        origin,
        serverId: expectedServerId,
      };
      const signal = controller.signal;
      const document = await discover({ connection, signal });
      assertActive(signal);
      return saveConnection({ ...connection, serverId: document.serverId });
    },
    async addDesktop(ticket, deviceName) {
      if (!desktop)
        throw new TypeError('Paired desktop transport is unavailable.');
      const signal = controller.signal;
      const paired = pairing(
        await desktop.pair(
          ticket,
          deviceName,
          AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
        ),
      );
      const connection: SavedAppConnection = {
        id: crypto.randomUUID(),
        kind: 'desktop',
        desktopPin: paired.pin,
      };
      let document: MobileConnectionDocument;
      try {
        document = await discover({ connection, paired, signal });
        assertActive(signal);
      } catch (error) {
        await desktop.forget(paired);
        throw error;
      }
      const existing = state.connections.find(
        (entry) =>
          entry.kind === 'desktop' &&
          entry.desktopPin === paired.pin &&
          entry.serverId === document.serverId,
      );
      return saveConnection(
        {
          ...connection,
          id: existing?.id ?? connection.id,
          serverId: document.serverId,
        },
        paired,
      );
    },
    select(id) {
      return select(id);
    },
    reconnect() {
      return reconnect(selectSignal());
    },
    async disconnect() {
      const signal = selectSignal();
      publish('disconnected');
      await serialize(async () => {
        assertActive(signal);
        await persist({ ...state, selectedId: null });
      });
      if (!signal.aborted) publish('disconnected');
    },
    async forget(id) {
      const selected = state.selectedId === id;
      const signal = selected ? selectSignal() : undefined;
      if (selected) publish('disconnected');
      await serialize(async () => {
        if (!state.connections.some((entry) => entry.id === id)) return;
        await store.remove(actorKey(id));
        await forgetPairing(id);
        const connections = state.connections.filter(
          (entry) => entry.id !== id,
        );
        await persist({
          connections,
          selectedId: state.selectedId === id ? null : state.selectedId,
        });
      });
      if (!signal?.aborted)
        publish(status, scope ?? undefined, session ?? undefined);
    },
    async signIn(body) {
      if (!signInPath)
        throw new TypeError('This app has no credential exchange registered.');
      const ctx = context(selectSignal());
      publish('checking');
      try {
        await serialize(async () => {
          assertActive(ctx.signal);
          await store.remove(actorKey(ctx.connection.id));
        });
        const document = await discover(ctx);
        await pinIdentity(ctx, document.serverId);
        const response = await request(ctx, signInPath, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify(body),
        });
        requireSuccess(response);
        const { accessToken, expiresAt } = object(await json(response));
        if (
          !token(accessToken) ||
          (expiresAt !== undefined &&
            (typeof expiresAt !== 'string' ||
              !(Date.parse(expiresAt) > Date.now())))
        ) {
          throw new ConnectedAppError('invalid-response');
        }
        const verified = await bootstrap(ctx, document.serverId, accessToken);
        await saveActor(ctx, { scope: verified.scope, accessToken, expiresAt });
        assertActive(ctx.signal);
        publish('connected', verified.scope, verified.session);
      } catch (error) {
        await failure(ctx, error);
        if (status === 'checking') publish('signed-out');
        throw error;
      }
    },
    async signOut() {
      const ctx = context(selectSignal());
      publish('signed-out');
      const actor = await currentActor(ctx.connection.id);
      await serialize(async () => {
        assertActive(ctx.signal);
        await store.remove(actorKey(ctx.connection.id));
      });
      if (!actor?.accessToken) return;
      const document = await discover(ctx);
      if (document.serverId !== actor.scope.serverId)
        throw new ConnectedAppError('incompatible');
      try {
        requireSuccess(
          await request(
            ctx,
            SESSION_PATH,
            { method: 'DELETE' },
            actor.accessToken,
          ),
        );
      } catch (error) {
        if (
          !(error instanceof ConnectedAppError) ||
          error.code !== 'signed-out'
        )
          throw error;
      }
    },
    async request(name, options = {}) {
      const operation = operationOf(name);
      const { expected, path, init } = requestOptions(operation, options);
      return (await dispatch(
        operation,
        expected,
        path,
        init,
        async (response) => response,
      )) as Response;
    },
    async invoke<T>(name: string, body?: unknown) {
      const operation = operationOf(name);
      return invoke<T>(
        operation,
        connectedScope(),
        bodyFor(operation, body),
        operation.idempotent ? crypto.randomUUID() : undefined,
      );
    },
    prepare(name, body) {
      const operation = operationOf(name);
      if (!operation.idempotent)
        throw new TypeError('Operation has no idempotency contract.');
      return {
        operation: name,
        scope: connectedScope(),
        path: operation.path,
        method: operation.method,
        idempotencyKey: crypto.randomUUID(),
        jsonBody: bodyFor(operation, body),
      };
    },
    async retry<T>(pending: PendingConnectedOperation) {
      const operation = operationOf(pending.operation);
      if (
        !operation.idempotent ||
        operation.path !== pending.path ||
        operation.method !== pending.method ||
        !REPLAY_KEY.test(pending.idempotencyKey) ||
        (pending.jsonBody !== undefined && typeof pending.jsonBody !== 'string')
      ) {
        throw new ConnectedAppError('forbidden');
      }
      return invoke<T>(
        operation,
        { ...pending.scope },
        pending.jsonBody,
        pending.idempotencyKey,
      );
    },
  };
}
