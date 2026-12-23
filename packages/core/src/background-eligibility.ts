/**
 * The rule for which instance methods may run in the background. A class lists
 * them in a static `backgroundEligibleMethods`, which `@backgroundEligible()`
 * from `@happyvertical/smrt-jobs` fills in. Absent means none.
 */

/**
 * Resolve the declared or inherited allowlist for a class, if any.
 *
 * @param ctor - The target object's constructor.
 * @returns A `Set` of allowed method names, or `null` when none is declared.
 */
export function getBackgroundEligibleMethods(
  ctor: unknown,
): ReadonlySet<string> | null {
  const declared = (
    ctor as
      | {
          backgroundEligibleMethods?:
            | ReadonlyArray<string>
            | ReadonlySet<string>;
        }
      | undefined
  )?.backgroundEligibleMethods;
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
