import type {
  ApplicationData,
  ApplicationDataScope,
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewState,
} from './application-data.js';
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
const MAX_RESULT = 256 * 1024;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 64;
const MAX_DESCRIPTORS = 128;
const IDLE_MS = 300_000;
const encoder = new TextEncoder();

function invalid(): never {
  throw new TypeError('Invalid application view data');
}

function text(value: unknown, max = 512): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    invalid();
  return value;
}

// Read only own enumerable data properties. Accessors, symbols and custom
// prototypes can otherwise change a value between validation and keying.
function fields(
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
    'app',
    'server',
    'tenant',
    'principal',
    'authorization',
    'learner',
    'contract',
  ]);
  return Object.freeze({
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
function json<T>(input: T, limit: number): { value: T; bytes: number } {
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
  settle(): void;
}
interface Entry {
  key: string;
  keyBytes: number;
  view: View;
  params: unknown;
  state: State;
  handles: Set<Subscriber>;
  flight?: Flight;
  timer?: ReturnType<typeof setTimeout>;
  expires?: number;
  retained?: {
    value: unknown;
    bytes: number;
    revision?: string;
    updatedAt: number;
  };
  reason?: Diagnostic['reason'];
  source?: Diagnostic['source'];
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
    parseParams,
    parseResult,
    load,
  } = view;
  if (
    typeof parseParams !== 'function' ||
    typeof parseResult !== 'function' ||
    typeof load !== 'function' ||
    (policy !== 'protected' && policy !== 'public') ||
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
    parseParams,
    parseResult,
    load,
  }) as View;
}

export function createViewRegistry(
  scope: Readonly<ApplicationDataScope>,
  onDenied: () => void,
) {
  const dependencies = createViewDependencies();
  const descriptors = new Map<string, { original: object; view: View }>();
  const entries = new Map<string, Entry>();
  let closed = false;
  let seeded = true;

  function assertOpen(): void {
    if (closed) throw new Error('Application data is disposed');
  }

  function remove(entry: Entry): void {
    clearTimeout(entry.timer);
    entries.delete(entry.key);
    entry.retained = undefined;
    entry.state = state('idle');
  }

  function park(entry: Entry): void {
    entry.expires = Date.now() + IDLE_MS;
    // Map insertion order tracks the oldest parked entry.
    entries.delete(entry.key);
    entries.set(entry.key, entry);
    entry.timer = setTimeout(() => remove(entry), IDLE_MS);
    if (typeof entry.timer === 'object') entry.timer.unref?.();
  }

  function reserve(bytes: number, adding: boolean): void {
    let total = bytes;
    for (const entry of entries.values())
      total += entry.keyBytes + (entry.retained?.bytes ?? 0);
    for (const entry of entries.values()) {
      if (total <= MAX_BYTES && entries.size + Number(adding) <= MAX_ENTRIES)
        return;
      if (entry.handles.size) continue;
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
    const existing = descriptors.get(view.name);
    if (
      existing &&
      (existing.original !== input ||
        existing.view.version !== view.version ||
        existing.view.policy !== view.policy ||
        existing.view.staleTimeMs !== view.staleTimeMs ||
        existing.view.parseParams !== view.parseParams ||
        existing.view.parseResult !== view.parseResult ||
        existing.view.load !== view.load ||
        JSON.stringify(existing.view.dependencies) !==
          JSON.stringify(view.dependencies))
    ) {
      throw new Error('Conflicting application view descriptor');
    }
    const parsed = json(
      view.parseParams(json(params, MAX_PARAMS).value),
      MAX_PARAMS,
    );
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
          handles: new Set(),
        };
        entries.set(key, created);
        return created;
      },
    };
  }

  function parse(view: View, value: unknown, revision: unknown) {
    const result = json(
      view.parseResult(json(value, MAX_RESULT).value),
      MAX_RESULT,
    );
    const token = revision === undefined ? undefined : text(revision);
    return {
      value: result.value,
      bytes: result.bytes + (token ? encoder.encode(token).length : 0),
      revision: token,
      updatedAt: Date.now(),
    };
  }

  function admit(
    entry: Entry,
    retained: NonNullable<Entry['retained']>,
    source: Diagnostic['source'],
  ): void {
    entry.retained = undefined;
    reserve(retained.bytes, false);
    entry.retained = retained;
    entry.source = source;
  }

  function fail(entry: Entry, flight: Flight, error: unknown): void {
    if (entry.flight !== flight) return;
    const denied = isDenied(error);
    if (entry.flight !== flight) return;
    if (denied) {
      onDenied();
      return;
    }
    entry.flight = undefined;
    entry.retained = undefined;
    entry.source = undefined;
    publish(entry, state('error'));
  }

  async function load(entry: Entry, flight: Flight): Promise<void> {
    const revision = entry.retained?.revision;
    try {
      const result = await entry.view.load(entry.params, {
        scope,
        signal: flight.controller.signal,
        ...(revision && { revision }),
      });
      if (entry.flight !== flight) return;
      const response = fields(result, ['kind', 'value', 'revision']);
      if (entry.flight !== flight) return;
      if (response.kind === 'denied' && Object.keys(response).length === 1) {
        onDenied();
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
        entry.source = 'unchanged';
      } else if (response.kind === 'data' && 'value' in response) {
        const retained = parse(entry.view, response.value, response.revision);
        if (entry.flight !== flight) return;
        admit(entry, retained, 'network');
      } else {
        invalid();
      }
      entry.flight = undefined;
      publish(entry, state('ready', entry.retained?.value));
    } catch (error) {
      fail(entry, flight, error);
    } finally {
      flight.settle();
    }
  }

  function activate(entry: Entry, reason: Diagnostic['reason']): Promise<void> {
    if (entry.flight && reason === 'activation') return entry.flight.promise;
    entry.reason = reason;
    if (
      reason === 'activation' &&
      entry.view.policy === 'public' &&
      entry.retained &&
      Date.now() - entry.retained.updatedAt <
        Math.min(entry.view.staleTimeMs ?? 30_000, IDLE_MS)
    ) {
      entry.source = entry.source === 'seed' ? 'seed' : 'cache';
      publish(entry, state('ready', entry.retained.value));
      return Promise.resolve();
    }
    const old = entry.flight;
    let settle!: () => void;
    const promise = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const flight = { controller: new AbortController(), promise, settle };
    entry.flight = flight;
    publish(entry, state('loading'));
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
    else void activate(entry, 'activation');
    const handle: ApplicationViewHandle<unknown> = {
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
        if (current.handles.size) return;
        current.state = state('idle');
        if (current.retained) park(current);
        else remove(current);
        cancel(current);
      },
    };
    return handle as ApplicationViewHandle<T>;
  };

  const seed: ApplicationData['seed'] = (view, params, input) => {
    assertOpen();
    const data = fields(input, [
      'scope',
      'name',
      'version',
      'value',
      'revision',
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
    const retained = parse(found.view, data.value, data.revision);
    assertOpen();
    if (!seeded || found.entry || entries.has(found.key)) return;
    const entry = found.create();
    try {
      admit(entry, retained, 'seed');
      park(entry);
    } catch (error) {
      remove(entry);
      throw error;
    }
  };

  function invalidate(
    sources: readonly string[] | undefined,
    reason: Diagnostic['reason'],
  ): void {
    if (closed) return;
    seeded = false;
    const affected = dependencies.affected(sources);
    for (const entry of [...entries.values()]) {
      if (!affected.has(entry.view.name)) continue;
      entry.retained = undefined;
      entry.source = undefined;
      if (entry.handles.size) void activate(entry, reason);
      else remove(entry);
    }
  }

  function dispose(status: 'idle' | 'denied'): void {
    closed = true;
    const pending = [...entries.values()];
    entries.clear();
    descriptors.clear();
    dependencies.clear();
    const terminal = state(status);
    for (const entry of pending) {
      clearTimeout(entry.timer);
      entry.retained = undefined;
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
  }

  return {
    open,
    seed,
    invalidate,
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
        })),
      ),
  };
}
