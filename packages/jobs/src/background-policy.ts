import {
  type CompatibleMethodDecorator,
  type CompatibleMethodDecoratorContext,
  type LegacyPropertyDecoratorTarget,
  ObjectRegistry,
  registerCompatibleMethodDecorator,
} from '@happyvertical/smrt-core';

// biome-ignore lint/suspicious/noExplicitAny: a method decorator must accept every method signature.
type AnyMethod = (this: unknown, ...args: any) => any;

/**
 * Policy controls for background job creation and dispatch.
 *
 * @remarks
 * These guards harden the background-jobs surface flagged by the S5 audit
 * (#1402):
 *
 * - {@link MAX_JOB_RETRIES} caps the retry count a caller can request so a
 *   misconfigured `.retries(n)` cannot pin a worker on a poison job forever.
 * - {@link assertWithinTenantCreationCap} bounds how many jobs a single tenant
 *   may hold in the queue at once, so one tenant cannot exhaust the shared
 *   worker pool (a cross-tenant denial of service).
 * - {@link isBackgroundEligibleMethod} / {@link backgroundEligible} form the
 *   default-deny allowlist of methods a persisted job row may invoke. A method
 *   nobody marked is refused when the job is enqueued and again when the runner
 *   would dispatch it.
 *
 * All three live in and are enforced by this package (`@happyvertical/smrt-jobs`).
 * Other packages only apply the marker; the readers are `enqueueJob()`,
 * `ScheduleRunner` and `TaskRunner`. Marking a method does not change what
 * anything outside the jobs package will call.
 */

/**
 * Hard ceiling on retry attempts a caller may request via `.retries(n)` /
 * `bg(..., { retries })`. Requests above this are clamped (not rejected) so
 * existing callers keep working while the worst case stays bounded.
 */
export const MAX_JOB_RETRIES = 25;

/**
 * Default maximum number of non-terminal (pending/running) jobs a single
 * tenant may hold in the queue at once. Configurable per call; `0` / negative
 * disables the cap.
 */
export const DEFAULT_TENANT_JOB_CAP = 10_000;

/**
 * Clamp a requested retry count to {@link MAX_JOB_RETRIES}.
 *
 * @param requested - The retry count supplied by the caller.
 * @returns A non-negative integer no greater than {@link MAX_JOB_RETRIES}.
 */
export function clampRetries(requested: number): number {
  if (Number.isNaN(requested) || requested < 0) {
    return 0;
  }
  if (requested === Number.POSITIVE_INFINITY) {
    return MAX_JOB_RETRIES;
  }
  return Math.min(Math.floor(requested), MAX_JOB_RETRIES);
}

/**
 * Error thrown when a tenant exceeds its allowed in-flight job count.
 */
export class TenantJobCapExceededError extends Error {
  constructor(
    public readonly tenantId: string,
    public readonly cap: number,
    public readonly current: number,
  ) {
    super(
      `Tenant "${tenantId}" has reached its background-job cap ` +
        `(${current}/${cap} in-flight). Refusing to enqueue another job.`,
    );
    this.name = 'TenantJobCapExceededError';
  }
}

/**
 * Throw {@link TenantJobCapExceededError} when a tenant is at or above its cap.
 *
 * @param tenantId - Tenant the new job would belong to (`null` = global; not
 *   subject to the per-tenant cap).
 * @param current - Current count of non-terminal jobs for the tenant.
 * @param cap - Maximum allowed; `<= 0` disables the check.
 */
export function assertWithinTenantCreationCap(
  tenantId: string | null | undefined,
  current: number,
  cap: number,
): void {
  if (!tenantId || cap <= 0) return;
  if (current >= cap) {
    throw new TenantJobCapExceededError(tenantId, cap, current);
  }
}

/**
 * Class shape that declares which methods may run as background jobs.
 */
export interface BackgroundEligibleClass {
  /**
   * Method names a persisted job row may invoke. A class that declares (and
   * inherits) none allows none. Subclasses inherit the list through the static
   * lookup; a subclass that declares its own static list replaces it.
   */
  backgroundEligibleMethods?: ReadonlyArray<string> | ReadonlySet<string>;
}

/**
 * Add method names to a class's background-eligible allowlist.
 *
 * Installs a static `backgroundEligibleMethods` set on the constructor, starting
 * from whatever the class already declares or inherits, so marking a subclass
 * never changes its parent. Use this when applying the
 * {@link backgroundEligible} decorator is inconvenient. Code that must not
 * import this package can declare the static array directly instead.
 *
 * @param ctor - The class constructor to annotate.
 * @param methods - Method names to allow.
 */
export function markBackgroundEligible(
  ctor: object,
  ...methods: string[]
): void {
  const target = ctor as { backgroundEligibleMethods?: ReadonlySet<string> };
  const set = new Set<string>(target.backgroundEligibleMethods ?? []);
  for (const method of methods) set.add(method);
  target.backgroundEligibleMethods = set;
}

/**
 * Decorator: allow an instance method to run as a background job.
 *
 * Background execution is default-deny: `enqueueJob()` (and so `bg()`,
 * `background()`, schedules and MCP tasks) and `TaskRunner` refuse any method
 * that is not marked. Subclasses inherit their parent's marks, including for
 * overrides of a marked method.
 *
 * Works under legacy (`experimentalDecorators`) and standard decorators. A
 * standard build that emits no decorator metadata applies the mark only when
 * the class is first constructed, so declare the static
 * `backgroundEligibleMethods` list there instead. Static methods are rejected:
 * the runner only calls instance methods.
 *
 * @example
 * ```ts
 * class Report extends SmrtObject {
 *   \@backgroundEligible()
 *   async regenerate() {}   // reachable from a job
 *
 *   async deleteEverything() {} // NOT reachable from a job
 * }
 * ```
 */
export function backgroundEligible(): CompatibleMethodDecorator {
  return ((
    targetOrValue: unknown,
    propertyKeyOrContext: CompatibleMethodDecoratorContext<unknown, AnyMethod>,
  ) => {
    const standard = typeof propertyKeyOrContext === 'object';
    // A legacy static member passes the constructor itself; the mark would
    // land on `Function` and every class would inherit it.
    if (
      standard
        ? propertyKeyOrContext.static
        : typeof targetOrValue === 'function'
    ) {
      const name = standard ? propertyKeyOrContext.name : propertyKeyOrContext;
      throw new TypeError(
        `@backgroundEligible() applies to instance methods, not static ${String(name)}`,
      );
    }
    registerCompatibleMethodDecorator(
      targetOrValue as LegacyPropertyDecoratorTarget | undefined,
      propertyKeyOrContext,
      (ctor, methodName) => markBackgroundEligible(ctor, methodName),
    );
  }) as CompatibleMethodDecorator;
}

/**
 * Resolve the declared or inherited allowlist for a class, if any.
 *
 * @param ctor - The target object's constructor.
 * @returns A `Set` of allowed method names, or `null` when none is declared.
 */
export function getBackgroundEligibleMethods(
  ctor: unknown,
): ReadonlySet<string> | null {
  const declared = (ctor as BackgroundEligibleClass | undefined)
    ?.backgroundEligibleMethods;
  if (declared == null) return null;
  return declared instanceof Set ? declared : new Set(declared);
}

/**
 * Whether a job may invoke a method on a given target class.
 *
 * @param ctor - Constructor of the resolved target class.
 * @param method - Method name from the job.
 * @returns `true` only when the method is marked on the class or a parent.
 */
export function isBackgroundEligibleMethod(
  ctor: unknown,
  method: string,
): boolean {
  return getBackgroundEligibleMethods(ctor)?.has(method) ?? false;
}

/**
 * A job or schedule targets a method that is not marked for background use.
 * Never retried: only a code change can make the same job succeed.
 */
export class BackgroundMethodNotEligibleError extends Error {
  readonly retryable = false;

  constructor(
    public readonly objectType: string,
    public readonly method: string,
  ) {
    super(
      `Method not background-eligible: ${objectType}.${method}. ` +
        `Mark ${method} with @backgroundEligible() from ` +
        '@happyvertical/smrt-jobs, or list it in the class static ' +
        'backgroundEligibleMethods.',
    );
    this.name = 'BackgroundMethodNotEligibleError';
  }
}

/**
 * The refusal for a model target known to this process, or `null` when the
 * method is marked or the class cannot be judged here.
 *
 * A producer may queue for a class only its workers load (unregistered, or a
 * manifest stub carrying no marks); `TaskRunner` still refuses those.
 */
export function findBackgroundRefusal(
  objectType: string,
  method: string,
): BackgroundMethodNotEligibleError | null {
  if (!ObjectRegistry.hasRuntimeConstructor(objectType)) return null;
  const ctor = ObjectRegistry.getClass(objectType)?.constructor;
  if (isBackgroundEligibleMethod(ctor, method)) return null;
  return new BackgroundMethodNotEligibleError(objectType, method);
}
