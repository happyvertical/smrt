import type {
  ApplicationData,
  ApplicationDataScope,
  ApplicationPreload,
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewSeed,
  ApplicationViewState,
  OwnerOptions,
} from './application-data.js';
import { createViewSnapshots } from './persistence/view-snapshots.js';
import {
  createViewDependencies,
  validateViewLinks,
} from './view-dependencies.js';
import { viewDiagnostics } from './view-diagnostics.js';

export function isDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  try {
    const status = (error as { status?: unknown }).status;
    return status === 401 || status === 403;
  } catch {
    return false;
  }
}

const MAX_PARAMS = 16 * 1024;
export const MAX_RESULT = 256 * 1024;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 64;
const MAX_DESCRIPTORS = 128;
const MAX_PRELOADS = 8;
export const SEED_AGE_MS = 30_000;
const IDLE_MS = 300_000;
const encoder = new TextEncoder();

function invalid(): never {
  throw new TypeError('Invalid application view data');
}

export function text(value: unknown, max = 512): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    invalid();
  return value;
}

// Read only own enumerable data properties. Accessors, symbols and custom
// prototypes can otherwise change a value between validation and keying.
export function fields(
  value: unknown,
  allowed?: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (
      typeof key !== 'string' ||
      (allowed && !allowed.includes(key)) ||
      ['__proto__', 'constructor', 'prototype'].includes(key)
    )
      invalid();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) invalid();
    result[key] = descriptor.value;
  }
  return result;
}

export function snapshotScope(
  input: ApplicationDataScope,
): Readonly<ApplicationDataScope> {
  const scope = fields(input, [
    'mode',
    'app',
    'server',
    'tenant',
    'principal',
    'authorization',
    'learner',
    'contract',
  ]);
  if (
    scope.mode !== undefined &&
    scope.mode !== 'local' &&
    scope.mode !== 'hosted'
  )
    invalid();
  return Object.freeze({
    ...(scope.mode !== undefined && { mode: scope.mode }),
    app: text(scope.app),
    server: text(scope.server),
    tenant: text(scope.tenant),
    principal: text(scope.principal),
    authorization: text(scope.authorization),
    ...(scope.learner !== undefined && { learner: text(scope.learner) }),
    contract: text(scope.contract),
  });
}

// Count encoded bytes as we copy, including escaping and punctuation. A
// repeated subtree must fit the same budget as its expanded wire form.
export function json<T>(input: T, limit: number): { value: T; bytes: number } {
  let bytes = 0;
  function count(chunk: string): void {
    bytes += encoder.encode(chunk).length;
    if (bytes > limit) invalid();
  }
  function copy(value: unknown, depth: number): unknown {
    if (depth > 16) invalid();
    if (
      value === null ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && value.length <= limit)
    ) {
      count(JSON.stringify(value));
      return value === 0 ? 0 : value;
    }
    count('[]');
    if (Array.isArray(value)) {
      if (
        Object.getPrototypeOf(value) !== Array.prototype ||
        value.length > limit ||
        Reflect.ownKeys(value).length !== value.length + 1
      )
        invalid();
      const result: unknown[] = [];
      for (let i = 0; i < value.length; i++) {
        const item = Object.getOwnPropertyDescriptor(value, i);
        if (!item?.enumerable || !('value' in item)) invalid();
        if (i) count(',');
        result.push(copy(item.value, depth + 1));
      }
      return Object.freeze(result);
    }
    const record = fields(value);
    const result: Record<string, unknown> = {};
    for (const [i, key] of Object.keys(record).sort().entries()) {
      if (key.length > limit) invalid();
      if (i) count(',');
      count(JSON.stringify(key));
      count(':');
      result[key] = copy(record[key], depth + 1);
    }
    return Object.freeze(result);
  }
  return { value: copy(input, 0) as T, bytes };
}

type View = ApplicationView<unknown, unknown>;
type State = ApplicationViewState<unknown>;
type Diagnostic = Parameters<typeof viewDiagnostics>[0][number];
interface Flight {
  controller: AbortController;
  promise: Promise<void>;
  speculative: boolean;
  preloaders: Set<() => void>;
  initial?: { subscriber: Subscriber; state: State };
  settle(): void;
}
interface Entry {
  key: string;
  keyBytes: number;
  view: View;
  params: unknown;
  state: State;
  handles: Set<Subscriber>;
  hydration?: State;
  flight?: Flight;
  timer?: ReturnType<typeof setTimeout>;
  offlineTimer?: ReturnType<typeof setTimeout>;
  expires?: number;
  retained?: {
    value: unknown;
    bytes: number;
    revision?: string;
    updatedAt: number;
    seedExpiresAt?: number;
  };
  reason?: Diagnostic['reason'];
  source?: Diagnostic['source'];
  hits: number;
  misses: number;
  failure?: Diagnostic['failure'];
  lastRefreshAt?: number;
}
interface Subscriber {
  state: State;
  listeners: Set<(state: State) => void>;
  entry?: Entry;
}

function state(status: State['status'], value?: unknown): State {
  return Object.freeze({ status, value });
}

function deliver(listener: (state: State) => void, current: State): void {
  try {
    listener(current);
  } catch {
    // Observer failures cannot turn a successful load or write into a failure.
  }
}

function notify(subscriber: Subscriber): void {
  const current = subscriber.state;
  for (const listener of [...subscriber.listeners]) {
    if (current !== subscriber.state) break;
    if (!subscriber.listeners.has(listener)) continue;
    deliver(listener, current);
  }
}

function publish(entry: Entry, next: State): void {
  entry.state = next;
  for (const handle of entry.handles) handle.state = next;
  for (const handle of [...entry.handles]) {
    if (handle.state === next) notify(handle);
  }
}

function cancel(entry: Entry): void {
  const flight = entry.flight;
  entry.flight = undefined;
  flight?.settle();
  flight?.controller.abort();
}

function descriptor<P, T>(view: ApplicationView<P, T>): View {
  const {
    name,
    version,
    dependencies,
    policy,
    staleTimeMs,
    offlineMaxAgeMs,
    parseSnapshot,
    parseParams,
    parseResult,
    load,
  } = view;
  if (
    typeof parseParams !== 'function' ||
    typeof parseResult !== 'function' ||
    typeof load !== 'function' ||
    (policy !== 'protected' && policy !== 'public') ||
    (parseSnapshot !== undefined && typeof parseSnapshot !== 'function') ||
    (offlineMaxAgeMs !== undefined &&
      (policy !== 'public' ||
        !Number.isSafeInteger(offlineMaxAgeMs) ||
        offlineMaxAgeMs <= 0 ||
        offlineMaxAgeMs > 86_400_000)) ||
    (staleTimeMs !== undefined &&
      (!Number.isSafeInteger(staleTimeMs) || staleTimeMs < 0))
  )
    invalid();
  validateViewLinks(name, dependencies);
  return Object.freeze({
    name,
    version: text(version, 128),
    dependencies: json(dependencies, MAX_PARAMS).value,
    policy,
    staleTimeMs,
    offlineMaxAgeMs,
    parseSnapshot,
    parseParams,
    parseResult,
    load,
  }) as View;
}

function parseParams(view: View, params: unknown) {
  return json(view.parseParams(json(params, MAX_PARAMS).value), MAX_PARAMS);
}

function parse(
  view: View,
  value: unknown,
  revision: unknown,
  projection = false,
) {
  const validate = projection
    ? (view.parseSnapshot ?? view.parseResult)
    : view.parseResult;
  const input = json(value, MAX_RESULT).value;
  const result = json(validate.call(view, input), MAX_RESULT);
  // A restored projection must round-trip without applying a wire transform twice.
  if (projection && JSON.stringify(result.value) !== JSON.stringify(input))
    invalid();
  const token = revision === undefined ? undefined : text(revision);
  return {
    value: result.value,
    bytes: result.bytes + (token ? encoder.encode(token).length : 0),
    revision: token,
    updatedAt: Date.now(),
  };
}

export function createApplicationViewSeed<P, T>(
  input: ApplicationDataScope,
  definition: ApplicationView<P, T>,
  params: P,
  response: { value: unknown; revision?: string },
): ApplicationViewSeed {
  const scope = snapshotScope(input);
  const view = descriptor(definition);
  if (
    scope.mode === 'local' ||
    (scope.learner !== undefined && view.offlineMaxAgeMs !== undefined)
  )
    invalid();
  const data = fields(response, ['value', 'revision']);
  if (!('value' in data)) invalid();
  const canonical = parseParams(view, params);
  const result = parse(view, data.value, data.revision);
  return Object.freeze({
    scope,
    name: view.name,
    version: view.version,
    params: canonical.value,
    issuedAt: result.updatedAt,
    value: result.value,
    ...(result.revision && { revision: result.revision }),
  });
}

export function createViewRegistry(
  scope: Readonly<ApplicationDataScope>,
  onDenied: () => void,
  options: OwnerOptions = {},
) {
  const dependencies = createViewDependencies();
  const descriptors = new Map<string, { original: object; view: View }>();
  const entries = new Map<string, Entry>();
  let closed = false;
  let suspended = false;
  let seeded = true;
  let hydrating = true;
  const localLoad = options.localLoad;
  const snapshots = options.offline
    ? createViewSnapshots(scope, () => invalidate(undefined, 'invalidate'))
    : undefined;

  function assertOpen(): void {
    if (closed) throw new Error('Application data is disposed');
    if (suspended) throw new Error('Application data is suspended');
  }

  function remove(entry: Entry): void {
    // A removed key can no longer distinguish a replay from a first handoff.
    if (entry.misses || entry.hits || entry.hydration) hydrating = false;
    clearTimeout(entry.timer);
    clearTimeout(entry.offlineTimer);
    entries.delete(entry.key);
    entry.retained = undefined;
    entry.hydration = undefined;
    entry.state = state('idle');
    cancel(entry);
  }

  function park(entry: Entry): void {
    const now = Date.now();
    const deadline = entry.retained?.seedExpiresAt;
    entry.expires = deadline === undefined ? now + IDLE_MS : deadline + 1;
    // Map insertion order tracks the oldest parked entry.
    entries.delete(entry.key);
    entries.set(entry.key, entry);
    entry.timer = setTimeout(() => remove(entry), entry.expires - now);
    if (typeof entry.timer === 'object') entry.timer.unref?.();
  }

  function reserve(bytes: number, adding: boolean, admitting?: Entry): void {
    let total = bytes;
    for (const entry of entries.values())
      total += entry.keyBytes + (entry.retained?.bytes ?? 0);
    for (const entry of entries.values()) {
      if (total <= MAX_BYTES && entries.size + Number(adding) <= MAX_ENTRIES)
        return;
      if (entry === admitting || entry.handles.size || entry.flight) continue;
      total -= entry.keyBytes + (entry.retained?.bytes ?? 0);
      remove(entry);
    }
    if (total > MAX_BYTES || entries.size + Number(adding) > MAX_ENTRIES) {
      throw new Error('Application view capacity exceeded');
    }
  }

  function lookup<P, T>(input: ApplicationView<P, T>, params: P) {
    assertOpen();
    const view = descriptor(input);
    if (localLoad && (view.policy !== 'protected' || !/[.:-]/.test(view.name)))
      invalid();
    if (view.offlineMaxAgeMs !== undefined && scope.learner !== undefined)
      invalid();
    const existing = descriptors.get(view.name);
    if (
      existing &&
      (existing.original !== input ||
        existing.view.version !== view.version ||
        existing.view.policy !== view.policy ||
        existing.view.staleTimeMs !== view.staleTimeMs ||
        existing.view.offlineMaxAgeMs !== view.offlineMaxAgeMs ||
        existing.view.parseSnapshot !== view.parseSnapshot ||
        existing.view.parseParams !== view.parseParams ||
        existing.view.parseResult !== view.parseResult ||
        existing.view.load !== view.load ||
        JSON.stringify(existing.view.dependencies) !==
          JSON.stringify(view.dependencies))
    ) {
      throw new Error('Conflicting application view descriptor');
    }
    const parsed = parseParams(view, params);
    assertOpen();
    if (!existing) {
      if (descriptors.size >= MAX_DESCRIPTORS)
        throw new Error('Too many application views');
      dependencies.register(view.name, view.dependencies);
      descriptors.set(view.name, { original: input, view });
    }
    const key = JSON.stringify([view.name, view.version, parsed.value]);
    const entry = entries.get(key);
    if (entry?.expires !== undefined && entry.expires <= Date.now())
      remove(entry);
    return {
      view,
      params: parsed.value,
      key,
      entry: entries.get(key),
      create(): Entry {
        const keyBytes = encoder.encode(key).length;
        reserve(keyBytes, true);
        const created: Entry = {
          key,
          keyBytes,
          view,
          params: parsed.value,
          state: state('idle'),
          hits: 0,
          misses: 0,
          handles: new Set(),
        };
        entries.set(key, created);
        return created;
      },
    };
  }

  function admit(
    entry: Entry,
    retained: NonNullable<Entry['retained']>,
    source: Diagnostic['source'],
  ): void {
    entry.retained = undefined;
    try {
      reserve(retained.bytes, false, entry);
    } catch (error) {
      entry.failure = 'capacity';
      throw error;
    }
    entry.retained = retained;
    entry.source = source;
  }

  function fail(
    entry: Entry,
    flight: Flight,
    error: unknown,
    failure: Diagnostic['failure'],
  ): void {
    if (entry.flight !== flight) return;
    const denied = isDenied(error);
    if (entry.flight !== flight) return;
    if (denied) {
      onDenied();
      return;
    }
    entry.flight = undefined;
    entry.failure ??= failure;
    entry.retained = undefined;
    entry.source = undefined;
    if (entry.handles.size) publish(entry, state('error'));
    else remove(entry);
  }

  async function load(entry: Entry, flight: Flight): Promise<void> {
    const revision = entry.retained?.revision;
    let failure: Diagnostic['failure'] = 'load';
    try {
      const context = {
        scope,
        signal: flight.controller.signal,
        ...(revision && { revision }),
      };
      const result = await (localLoad
        ? localLoad(entry.view.name, entry.view.version, entry.params, context)
        : entry.view.load(entry.params, context));
      if (entry.flight !== flight) return;
      failure = 'invalid';
      const response = fields(result, ['kind', 'value', 'revision']);
      if (entry.flight !== flight) return;
      if (response.kind === 'denied' && Object.keys(response).length === 1) {
        onDenied();
        return;
      }
      const maxAgeMs = entry.view.offlineMaxAgeMs;
      if (response.kind === 'offline' && Object.keys(response).length === 1) {
        if (!snapshots || !maxAgeMs) invalid();
        const snapshot = await snapshots.load(entry.key, maxAgeMs);
        if (entry.flight !== flight) return;
        if (!snapshot) invalid();
        const restored = parse(entry.view, snapshot.value, undefined, true);
        if (entry.flight !== flight) return;
        const now = Date.now();
        if (snapshot.savedAt > now || snapshot.expiresAt <= now) invalid();
        restored.updatedAt = snapshot.savedAt;
        admit(entry, restored, 'offline');
        const offline = Object.freeze({
          savedAt: snapshot.savedAt,
          expiresAt: snapshot.expiresAt,
        });
        entry.offlineTimer = setTimeout(() => {
          entry.retained = undefined;
          entry.source = undefined;
          entry.failure = 'invalid';
          if (entry.handles.size) publish(entry, state('error'));
          else remove(entry);
        }, snapshot.expiresAt - now);
        if (typeof entry.offlineTimer === 'object')
          entry.offlineTimer.unref?.();
        entry.flight = undefined;
        entry.hits++;
        if (entry.handles.size) {
          publish(
            entry,
            Object.freeze({ ...state('ready', restored.value), offline }),
          );
        } else {
          entry.state = state('idle');
          park(entry);
        }
        return;
      }
      if (
        response.kind === 'unchanged' &&
        !('value' in response) &&
        revision &&
        response.revision === revision &&
        entry.retained
      ) {
        entry.retained.updatedAt = Date.now();
        entry.retained.seedExpiresAt = undefined;
        entry.source = 'unchanged';
        entry.hits++;
      } else if (response.kind === 'data' && 'value' in response) {
        const retained = parse(entry.view, response.value, response.revision);
        if (entry.flight !== flight) return;
        admit(entry, retained, 'network');
        if (snapshots && maxAgeMs) {
          void snapshots
            .save(entry.key, retained.value, maxAgeMs)
            .catch(() => {});
        }
      } else {
        invalid();
      }
      entry.flight = undefined;
      if (!entry.handles.size) {
        entry.state = state('idle');
        park(entry);
      } else if (flight.speculative && entry.view.policy === 'protected') {
        // The speculative read can supply a revision, never a visible grant.
        void activate(entry, 'activation');
      } else {
        publish(entry, state('ready', entry.retained?.value));
      }
    } catch (error) {
      fail(entry, flight, error, failure);
    } finally {
      flight.settle();
    }
  }

  function activate(
    entry: Entry,
    reason: Diagnostic['reason'],
    initialSubscriber?: Subscriber,
  ): Promise<void> {
    if (closed || suspended) return Promise.resolve();
    if (entry.flight && (reason === 'activation' || reason === 'recheck'))
      return entry.flight.promise;
    clearTimeout(entry.offlineTimer);
    const now = Date.now();
    const expires = entry.retained?.seedExpiresAt;
    if (
      entry.source === 'offline' ||
      (expires !== undefined && (now > expires || now < expires - SEED_AGE_MS))
    ) {
      entry.retained = undefined;
      entry.source = undefined;
      entry.hydration = undefined;
    }
    const initial = entry.hydration;
    entry.hydration = undefined;
    entry.reason = reason;
    entry.failure = undefined;
    if (
      reason === 'activation' &&
      entry.view.policy === 'public' &&
      entry.retained &&
      now - entry.retained.updatedAt <
        Math.min(entry.view.staleTimeMs ?? 30_000, IDLE_MS)
    ) {
      entry.source = entry.source === 'seed' ? 'seed' : 'cache';
      entry.hits++;
      if (entry.handles.size)
        publish(entry, state('ready', entry.retained.value));
      return Promise.resolve();
    }
    clearTimeout(entry.timer);
    entry.expires = undefined;
    const old = entry.flight;
    entry.misses++;
    entry.lastRefreshAt = Date.now();
    let settle!: () => void;
    const promise = new Promise<void>((resolve) => {
      settle = resolve;
    });
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    const flight: Flight = {
      controller: new AbortController(),
      promise,
      speculative: !entry.handles.size,
      preloaders: new Set(),
      initial:
        initial && initialSubscriber
          ? { state: initial, subscriber: initialSubscriber }
          : undefined,
      settle() {
        clearTimeout(initialTimer);
        flight.initial = undefined;
        for (const finish of flight.preloaders) finish();
        settle();
      },
    };
    entry.flight = flight;
    if (flight.initial && expires !== undefined) {
      initialTimer = setTimeout(
        () => {
          if (entry.flight !== flight || !flight.initial) return;
          flight.initial = undefined;
          publish(entry, state('loading'));
        },
        expires - now + 1,
      );
      if (typeof initialTimer === 'object') initialTimer.unref?.();
    }
    // A timer rechecks the same active representation. Existing subscribers
    // may keep it while the service checks access. New subscribers wait for
    // admission, and a transport gap or explicit invalidation hides all values.
    if (reason === 'recheck' && entry.retained) {
      entry.state = state('loading');
    } else {
      publish(entry, state('loading'));
    }
    old?.settle();
    old?.controller.abort();
    if (entry.flight === flight) void load(entry, flight);
    return promise;
  }

  const open: ApplicationData['open'] = <P, T>(
    view: ApplicationView<P, T>,
    params: P,
  ) => {
    const found = lookup(view, params);
    const entry = found.entry ?? found.create();
    clearTimeout(entry.timer);
    entry.expires = undefined;
    const subscriber: Subscriber = {
      state: state('idle'),
      listeners: new Set(),
      entry,
    };
    entry.handles.add(subscriber);
    if (entry.flight) subscriber.state = entry.state;
    else void activate(entry, 'activation', subscriber);
    const handle: ApplicationViewHandle<unknown> = {
      get initial() {
        const initial = subscriber.entry?.flight?.initial;
        const expiry = subscriber.entry?.retained?.seedExpiresAt;
        if (initial?.subscriber !== subscriber || expiry === undefined)
          return undefined;
        const now = Date.now();
        return now <= expiry && now >= expiry - SEED_AGE_MS
          ? initial.state
          : undefined;
      },
      get state() {
        return subscriber.state;
      },
      subscribe(listener) {
        if (subscriber.entry) subscriber.listeners.add(listener);
        deliver(listener, subscriber.state);
        return () => {
          subscriber.listeners.delete(listener);
        };
      },
      refresh() {
        return subscriber.entry
          ? activate(subscriber.entry, 'refresh')
          : Promise.resolve();
      },
      dispose() {
        const current = subscriber.entry;
        if (!current) return;
        subscriber.entry = undefined;
        subscriber.state = state('idle');
        subscriber.listeners.clear();
        current.handles.delete(subscriber);
        if (current.flight?.initial?.subscriber === subscriber)
          current.flight.initial = undefined;
        if (current.handles.size) return;
        if (current.flight?.preloaders.size) {
          current.flight.speculative = true;
          return;
        }
        current.state = state('idle');
        if (current.retained) park(current);
        else remove(current);
        cancel(current);
      },
    };
    return handle as ApplicationViewHandle<T>;
  };

  const preload: ApplicationData['preload'] = (view, params) => {
    const found = lookup(view, params);
    const completed: ApplicationPreload = {
      done: Promise.resolve(),
      cancel() {},
    };
    const pendingFlight = found.entry?.flight;
    if (
      !pendingFlight?.speculative &&
      !pendingFlight?.preloaders.size &&
      [...entries.values()].filter(
        (entry) => entry.flight?.speculative || entry.flight?.preloaders.size,
      ).length >= MAX_PRELOADS
    )
      return completed;
    const entry = found.entry ?? found.create();
    if (!entry.flight && !entry.handles.size)
      void activate(entry, 'activation');
    if (!entry.flight) return completed;

    let resolve!: () => void;
    const done = new Promise<void>((settle) => {
      resolve = settle;
    });
    let pending: { entry: Entry; flight: Flight } | undefined = {
      entry,
      flight: entry.flight,
    };
    function finish() {
      pending?.flight.preloaders.delete(finish);
      pending = undefined;
      resolve();
    }
    entry.flight.preloaders.add(finish);
    return {
      done,
      cancel() {
        if (!pending) return;
        const { entry, flight } = pending;
        finish();
        if (
          entry.flight !== flight ||
          entry.handles.size ||
          flight.preloaders.size
        )
          return;
        if (entry.retained) {
          entry.state = state('idle');
          park(entry);
          cancel(entry);
        } else remove(entry);
      },
    };
  };

  function seedEntry<P, T>(
    view: ApplicationView<P, T>,
    params: P,
    input: unknown,
    hydrate: boolean,
  ): State | undefined {
    assertOpen();
    if (localLoad) invalid();
    const data = fields(input, [
      'scope',
      'name',
      'version',
      'value',
      'revision',
      ...(hydrate ? ['params', 'issuedAt'] : []),
    ]);
    if (
      JSON.stringify(snapshotScope(data.scope as ApplicationDataScope)) !==
        JSON.stringify(scope) ||
      data.name !== view.name ||
      data.version !== view.version ||
      !('value' in data)
    )
      invalid();
    const found = lookup(view, params);
    const retained: NonNullable<Entry['retained']> = parse(
      found.view,
      data.value,
      data.revision,
      hydrate,
    );
    assertOpen();
    if (hydrate) {
      const issuedAt = data.issuedAt;
      if (
        JSON.stringify(json(data.params, MAX_PARAMS).value) !==
          JSON.stringify(found.params) ||
        typeof issuedAt !== 'number' ||
        !Number.isSafeInteger(issuedAt) ||
        issuedAt < 0 ||
        issuedAt > Date.now()
      )
        invalid();
      if (!hydrating || Date.now() - issuedAt > SEED_AGE_MS) return;
      retained.updatedAt = issuedAt;
      retained.seedExpiresAt = issuedAt + SEED_AGE_MS;
    }
    if (!seeded || entries.has(found.key)) return;
    const entry = found.create();
    try {
      admit(entry, retained, 'seed');
      if (hydrate) {
        entry.hydration = Object.freeze({
          ...state('ready', retained.value),
          initial: true,
        });
      }
      park(entry);
      return entry.hydration;
    } catch (error) {
      remove(entry);
      throw error;
    }
  }

  const seed: ApplicationData['seed'] = (view, params, input) => {
    seedEntry(view, params, input, false);
  };

  const hydrate: ApplicationData['hydrate'] = <P, T>(
    view: ApplicationView<P, T>,
    params: P,
    input: ApplicationViewSeed,
  ) =>
    seedEntry(view, params, input, true) as ApplicationViewState<T> | undefined;

  function invalidate(
    sources: readonly string[] | undefined,
    reason: Diagnostic['reason'],
  ): void {
    if (closed) return;
    seeded = false;
    if (reason !== 'recheck' && reason !== 'unavailable')
      void snapshots?.clear().catch(() => {});
    const affected = dependencies.affected(sources);
    for (const entry of [...entries.values()]) {
      if (!affected.has(entry.view.name)) continue;
      if (reason === 'recheck' && !entry.handles.size) continue;
      if (reason !== 'recheck') {
        entry.retained = undefined;
        entry.hydration = undefined;
        entry.source = undefined;
      }
      if (entry.handles.size) void activate(entry, reason);
      else remove(entry);
    }
  }

  function suspend(): void {
    if (closed || suspended) return;
    suspended = true;
    seeded = false;
    const pending = [...entries.values()].map((entry) => ({
      entry,
      flight: entry.flight,
    }));
    for (const { entry } of pending) {
      entry.flight = undefined;
      clearTimeout(entry.offlineTimer);
      entry.retained = undefined;
      entry.hydration = undefined;
      entry.source = undefined;
      if (!entry.handles.size) {
        remove(entry);
        continue;
      }
      entry.state = state('loading');
      for (const subscriber of entry.handles) subscriber.state = entry.state;
    }
    for (const { entry, flight } of pending) {
      flight?.settle();
      flight?.controller.abort();
      if (!suspended || closed) continue;
      for (const subscriber of entry.handles) notify(subscriber);
    }
  }

  async function dispose(status: 'idle' | 'denied'): Promise<void> {
    closed = true;
    const pending = [...entries.values()];
    entries.clear();
    descriptors.clear();
    dependencies.clear();
    const terminal = state(status);
    for (const entry of pending) {
      clearTimeout(entry.timer);
      clearTimeout(entry.offlineTimer);
      entry.retained = undefined;
      entry.hydration = undefined;
      entry.state = terminal;
      for (const subscriber of entry.handles) {
        subscriber.entry = undefined;
        subscriber.state = terminal;
      }
    }
    for (const entry of pending) {
      cancel(entry);
      for (const subscriber of entry.handles) {
        notify(subscriber);
        subscriber.listeners.clear();
      }
      entry.handles.clear();
    }
    if (snapshots) {
      try {
        if (status === 'denied') await snapshots.clear();
      } finally {
        await snapshots.dispose();
      }
    }
  }

  return {
    open,
    preload,
    hydrate,
    seed,
    invalidate,
    suspend,
    get suspended() {
      return suspended;
    },
    resume() {
      suspended = false;
      invalidate(undefined, 'resume');
    },
    dispose,
    diagnostics: () =>
      viewDiagnostics(
        [...entries.values()].map((entry) => ({
          name: entry.view.name,
          policy: entry.view.policy,
          dependencies: entry.view.dependencies,
          status: entry.state.status,
          subscribers: entry.handles.size,
          inFlight: !!entry.flight,
          updatedAt: entry.retained?.updatedAt,
          source: entry.source,
          reason: entry.reason,
          hits: entry.hits,
          misses: entry.misses,
          failure: entry.failure,
          lastRefreshAt: entry.lastRefreshAt,
        })),
      ),
  };
}
