/** Application-configured runtime exposure. This leaf module is browser-safe. */

export interface RuntimeExposureContext {
  surface: 'rest' | 'mcp' | 'cli' | 'assistant' | 'screen';
  /** Resolved by the host, never from tool arguments. Missing context denies by default. */
  tenantId?: string | null;
  request?: Request;
  locals?: unknown;
}

export interface RuntimeExposureModel {
  qualifiedName?: string;
  /** Registry replacement provenance, not arbitrary inheritance. */
  replacedQualifiedNames?: readonly string[];
}

export interface RuntimeExposureGate {
  isEnabled(
    model: RuntimeExposureModel,
    context: RuntimeExposureContext,
  ): boolean;
  subscribe?(listener: () => void): () => void;
}

declare global {
  var __smrtRuntimeExposure:
    | {
        gate?: RuntimeExposureGate;
        unsubscribe?: () => void;
        listeners: Set<() => void>;
      }
    | undefined;
}

function state() {
  globalThis.__smrtRuntimeExposure ??= { listeners: new Set() };
  return globalThis.__smrtRuntimeExposure;
}

/** Whether this process opted into live exposure (also controls catalog cache policy). */
export function hasRuntimeExposureGate(): boolean {
  return (
    !!state().gate ||
    (globalThis.__smrtModelReadiness?.size ?? 0) > 0 ||
    (globalThis.__smrtModelOwners?.size ?? 0) > 0
  );
}

/** Invalidate connected tool catalogs after host policy or preference changes. */
export function notifyRuntimeExposureChanged(): void {
  for (const listener of [...state().listeners]) {
    try {
      listener();
    } catch {
      /* A disconnected client must not block a change. */
    }
  }
}

/** Install before serving requests. Undefined preserves the historical behavior. */
export function setRuntimeExposureGate(
  gate: RuntimeExposureGate | undefined,
): void {
  const slot = state();
  slot.unsubscribe?.();
  slot.gate = gate;
  slot.unsubscribe = gate?.subscribe?.(notifyRuntimeExposureChanged);
  notifyRuntimeExposureChanged();
}

/** Notification carries no tenant data; each client re-reads its own catalog. */
export function subscribeRuntimeExposure(listener: () => void): () => void {
  state().listeners.add(listener);
  return () => {
    state().listeners.delete(listener);
  };
}

/** Applications can hold models closed while a pending schema revision is activated. */
declare global {
  var __smrtModelReadiness: Map<string, boolean> | undefined;
}
export function setRuntimeModelReadiness(
  models: Iterable<string>,
  ready: boolean | undefined,
): void {
  globalThis.__smrtModelReadiness ??= new Map();
  for (const model of models)
    if (ready === undefined) globalThis.__smrtModelReadiness.delete(model);
    else globalThis.__smrtModelReadiness.set(model, ready);
  notifyRuntimeExposureChanged();
}

declare global {
  var __smrtModelOwners: Map<string, RuntimeModelClaim> | undefined;
}

/**
 * An ownership claim. `registeredClass` is set only when the claim was made
 * for a specific registration (never read from an inherited property).
 */
interface RuntimeModelClaim {
  tenantId: string;
  registeredClass: unknown;
}

/**
 * The tenant whose app model journal registered a run-time model (an editor
 * list or provider replacement). The registry is process-global, so exposure
 * admits such a model only for that tenant. Passing the registered class
 * scopes the claim to that registration: once the registry holds another
 * class under the identity (a reset registry), the claim no longer applies.
 * undefined clears the owner.
 */
export function setRuntimeModelOwner(
  models: Iterable<string | { qualifiedName: string; constructor: unknown }>,
  tenantId: string | undefined,
): void {
  globalThis.__smrtModelOwners ??= new Map();
  for (const model of models) {
    const id = typeof model === 'string' ? model : model.qualifiedName;
    if (tenantId === undefined) globalThis.__smrtModelOwners.delete(id);
    else
      globalThis.__smrtModelOwners.set(id, {
        tenantId,
        registeredClass:
          typeof model === 'string' ? undefined : model.constructor,
      });
  }
  notifyRuntimeExposureChanged();
}

/** Explicit editor readiness; undefined means this model is not managed by an editor. */
export function getRuntimeModelReadiness(model: string): boolean | undefined {
  return globalThis.__smrtModelReadiness?.get(model);
}

/** Missing identity, unavailable enabled-set and predicate errors all fail closed. */
export function isRuntimeModelEnabled(
  model: RuntimeExposureModel | string | undefined,
  context: RuntimeExposureContext,
): boolean {
  const identity = typeof model === 'string' ? { qualifiedName: model } : model;
  if (
    [identity?.qualifiedName, ...(identity?.replacedQualifiedNames ?? [])].some(
      (id) => id && getRuntimeModelReadiness(id) === false,
    )
  )
    return false;
  // Another tenant's customised registration is never served to this tenant.
  // A context without a tenant (a generator built once, resolving tenancy
  // later; a single-tenant host) is not "another tenant": it is admitted
  // here and left to the gate, so a single-tenant host's own lists work.
  const claim = identity?.qualifiedName
    ? globalThis.__smrtModelOwners?.get(identity.qualifiedName)
    : undefined;
  const registered =
    identity && Object.hasOwn(identity, 'constructor')
      ? (identity as { constructor?: unknown }).constructor
      : undefined;
  if (
    claim &&
    context.tenantId != null &&
    claim.tenantId !== context.tenantId &&
    (claim.registeredClass === undefined ||
      registered === undefined ||
      registered === claim.registeredClass)
  )
    return false;
  const gate = state().gate;
  if (!gate) return true;
  try {
    return (
      gate.isEnabled(
        typeof model === 'string' ? { qualifiedName: model } : (model ?? {}),
        context,
      ) === true
    );
  } catch {
    return false;
  }
}

/** Filter AOT definitions for this request; never mutate or truncate the stored superset. */
export function filterRuntimeExposure<T>(
  definitions: readonly T[],
  model: (definition: T) => RuntimeExposureModel | string | undefined,
  context: RuntimeExposureContext,
): T[] {
  return definitions.filter((definition) =>
    isRuntimeModelEnabled(model(definition), context),
  );
}
