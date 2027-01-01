import { isReservedInstanceField } from '../reserved-field-names';
import { getRowValues, isServiceOptionKey } from '../service-options';
import { isDecoratorRuntimeFramePath } from '../utils/stack-frames';
import { getClassByConstructor } from './name-resolver';
import {
  getClasses,
  isWrappedSmrtConstructor,
  registerSmrtConstructorWrapper,
  unwrapSmrtConstructor,
} from './shared-state';
import type { RegisteredClass, SmrtObjectConstructor } from './types';

const FRAMEWORK_BASE_SYMBOL = Symbol.for('smrt.frameworkBase');
const PROBING_CONSTRUCTOR_DEFAULTS = Symbol.for(
  '@happyvertical/smrt-core/probing-constructor-defaults',
);

interface ClassConstructorProbeResult {
  defaults: ReadonlyMap<string, unknown>;
  baselineWriteCounts: ReadonlyMap<string, number>;
}

interface ActiveWriteTrackerFrame {
  newTarget: Function;
  keysToTrack: ReadonlySet<string>;
  values: Map<string, unknown>;
  writeCounts: Map<string, number>;
  installedOn: object | null;
  ignoreWritesAfterOptionRead?: ReadonlySet<string>;
  rawOptions?: Record<string, unknown>;
  completedBase?: Function;
  rewrittenCopies?: Set<string>;
  nativeParentKeys?: Set<string>;
}

const activeTrackerStack: ActiveWriteTrackerFrame[] = [];

const classProbeCache = new WeakMap<
  Function,
  ClassConstructorProbeResult | null
>();
const nativeConstructorAssignedCache = new WeakMap<
  Function,
  ReadonlySet<string>
>();
const ownConstructorAssignedCache = new WeakMap<
  Function,
  ReadonlySet<string>
>();
const constructorNormalizedSnapshots = new WeakMap<
  object,
  Map<string, unknown>
>();
const baseInternalKeysCache = new WeakMap<Function, ReadonlySet<string>>();

function findSmrtObjectBaseConstructor(ctor: Function): Function | undefined {
  if (Object.hasOwn(ctor, FRAMEWORK_BASE_SYMBOL)) {
    return undefined;
  }
  let proto = Object.getPrototypeOf(ctor);
  while (typeof proto === 'function' && proto !== Function.prototype) {
    if (
      Object.hasOwn(proto, FRAMEWORK_BASE_SYMBOL) ||
      proto.name === 'SmrtObject'
    ) {
      return proto;
    }
    proto = Object.getPrototypeOf(proto);
  }
  return undefined;
}

function getBaseInternalKeys(baseCtor: Function): ReadonlySet<string> {
  const cached = baseInternalKeysCache.get(baseCtor);
  if (cached) return cached;
  try {
    const probe = Reflect.construct(baseCtor, [
      {
        _extractingFields: true,
        _skipRegistration: true,
        _skipLoad: true,
        [PROBING_CONSTRUCTOR_DEFAULTS]: true,
      },
    ]) as object;
    const keys = new Set(Object.getOwnPropertyNames(probe));
    keys.delete('created_at');
    keys.delete('updated_at');
    baseInternalKeysCache.set(baseCtor, keys);
    return keys;
  } catch {
    return new Set([
      'options',
      '_id',
      '_slug',
      '_context',
      '_tableName',
      '_loadedRelationships',
      '_persisted',
      '_explicitId',
      '_insertOnly',
      '_insertOnlyPreserveDerivedSlug',
      '_derivedSlug',
      '_derivedSlugBase',
      '_adoptNaturalKey',
      '_mayReplaceRow',
      '_replaceableRows',
      '_settlingReplacement',
      '_syncMetadata',
      '_displayLabel',
      '_writeThroughDraft',
      '_writeThroughRead',
      '_writingThrough',
      '_writeThroughOriginalLinks',
      '_db',
      '_ai',
      '_fs',
      '_className',
    ]);
  }
}

function isPlainHydrationObject(
  value: unknown,
): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isDateValue(value: unknown): value is Date {
  return (
    value instanceof Date ||
    (typeof value === 'object' &&
      value !== null &&
      Object.prototype.toString.call(value) === '[object Date]' &&
      typeof (value as Date).getTime === 'function')
  );
}

function cloneHydrationValue(value: unknown, depth = 0): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value !== 'object' ||
    depth > 16
  ) {
    return value;
  }
  if (isDateValue(value)) return value;
  if (Array.isArray(value)) {
    return value.map((item) => cloneHydrationValue(item, depth + 1));
  }
  if (isPlainHydrationObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      Object.defineProperty(out, k, {
        value: cloneHydrationValue(v, depth + 1),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}

function valuesMatchInitializerDefault(
  current: unknown,
  defaultVal: unknown,
  tBefore: number,
  tAfter: number,
  depth = 0,
): boolean {
  if (Object.is(current, defaultVal)) return true;
  if (depth > 16) return false;
  if (isDateValue(current) && isDateValue(defaultVal)) {
    const ms = current.getTime();
    return (
      ms === defaultVal.getTime() || (ms >= tBefore - 15 && ms <= tAfter + 15)
    );
  }
  if (current instanceof RegExp && defaultVal instanceof RegExp) {
    return (
      current.source === defaultVal.source && current.flags === defaultVal.flags
    );
  }
  if (Array.isArray(current) && Array.isArray(defaultVal)) {
    return (
      current.length === defaultVal.length &&
      current.every((item, idx) =>
        valuesMatchInitializerDefault(
          item,
          defaultVal[idx],
          tBefore,
          tAfter,
          depth + 1,
        ),
      )
    );
  }
  if (isPlainHydrationObject(current) && isPlainHydrationObject(defaultVal)) {
    const currentKeys = Object.keys(current);
    const defaultKeys = Object.keys(defaultVal);
    return (
      currentKeys.length === defaultKeys.length &&
      currentKeys.every(
        (k) =>
          Object.hasOwn(defaultVal, k) &&
          valuesMatchInitializerDefault(
            current[k],
            defaultVal[k],
            tBefore,
            tAfter,
            depth + 1,
          ),
      )
    );
  }
  return false;
}

export function findHydrationPropertyDescriptor(
  target: object,
  key: string,
): PropertyDescriptor | undefined {
  let current: object | null = target;
  while (current) {
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (descriptor) return descriptor;
    current = Object.getPrototypeOf(current);
  }
  return undefined;
}

function findSubclassSetterDescriptor(
  instance: object,
  key: string,
  basePrototype: object | undefined,
): PropertyDescriptor | undefined {
  let proto = Object.getPrototypeOf(instance);
  while (
    proto &&
    proto !== basePrototype &&
    proto !== Object.prototype &&
    proto !== Function.prototype
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    if (descriptor) {
      return typeof descriptor.set === 'function' ? descriptor : undefined;
    }
    proto = Object.getPrototypeOf(proto);
  }
  return undefined;
}

function isDeclaredModelFieldSync(
  registered: RegisteredClass | undefined,
  newTarget: Function,
  key: string,
): boolean {
  if (registered?.fields?.has(key) || registered?.inheritedFields?.has(key)) {
    return true;
  }
  // Walk prototype constructors first (covers runtime subclasses and anonymous
  // replacements before string-keyed `inheritedFields` is materialized).
  let proto = Object.getPrototypeOf(newTarget);
  while (typeof proto === 'function' && proto !== Function.prototype) {
    if (
      Object.hasOwn(proto, FRAMEWORK_BASE_SYMBOL) ||
      proto.name === 'SmrtObject'
    ) {
      break;
    }
    const parentReg = getClassByConstructor(
      proto as unknown as SmrtObjectConstructor,
    );
    if (parentReg?.fields?.has(key) || parentReg?.inheritedFields?.has(key)) {
      return true;
    }
    proto = Object.getPrototypeOf(proto);
  }
  // Also walk manifest string ancestry when constructors are manifest stubs.
  if (registered) {
    const classes = getClasses();
    let parentName = registered.extends;
    const visited = new Set<string>();
    while (parentName && !visited.has(parentName)) {
      visited.add(parentName);
      const parent = classes.get(parentName);
      if (!parent) break;
      if (parent.fields?.has(key) || parent.inheritedFields?.has(key)) {
        return true;
      }
      parentName = parent.extends;
    }
  }
  return false;
}

/**
 * Hook invoked at the end of `SmrtObject`'s base constructor (`super(options)`)
 * to install temporary configurable tracking accessors for candidate field keys
 * before subclass field initializers and custom constructor statements execute.
 *
 * Under lowered field initializers (`this.field = default`, used by Oxc/Vite/TS
 * with legacy decorators), every field initializer triggers `set` once per
 * declaring class (`baselineWriteCounts`), and any explicit `this.field = ...`
 * in a custom constructor body increments `writeCounts` above that baseline —
 * even when the normalized value equals the field default or runs behind a
 * conditional option branch, while ignoring constructors that merely read
 * `options.field` to compute a different property (#6626).
 */
export function installSmrtConstructorWriteTracker(
  instance: object,
  _options: unknown,
): void {
  if (activeTrackerStack.length === 0) return;
  const frame = activeTrackerStack[activeTrackerStack.length - 1];
  if (
    !frame ||
    frame.installedOn !== null ||
    unwrapSmrtConstructor(instance.constructor) !==
      unwrapSmrtConstructor(frame.newTarget)
  ) {
    return;
  }
  frame.installedOn = instance;
  const baseCtor = findSmrtObjectBaseConstructor(frame.newTarget);
  const basePrototype = baseCtor?.prototype as object | undefined;

  for (const key of frame.keysToTrack) {
    if (
      Object.hasOwn(instance, key) ||
      findSubclassSetterDescriptor(instance, key, basePrototype)
    ) {
      continue;
    }
    trackConstructorField(instance, key, frame);
  }
}

function trackConstructorField(
  instance: object,
  key: string,
  frame: ActiveWriteTrackerFrame,
): void {
  let copyOwner: Function | undefined;
  Object.defineProperty(instance, key, {
    get() {
      return frame.values.get(key);
    },
    set(val: unknown) {
      frame.values.set(key, val);
      const owner = frame.completedBase ?? frame.newTarget;
      if (copyOwner !== owner) frame.rewrittenCopies?.delete(key);
      const isVerbatimOptionEcho =
        frame.rawOptions !== undefined && Object.is(val, frame.rawOptions[key]);
      if (isVerbatimOptionEcho) {
        // A copy alone is not normalization. Count it only if the same
        // constructor rewrites the field, e.g. this.tags = clean(this.tags).
        // The defaults probe also runs clean(), but has no input to copy.
        copyOwner = owner;
      } else if (!frame.ignoreWritesAfterOptionRead?.has(key)) {
        if (copyOwner === owner) {
          frame.rewrittenCopies ??= new Set();
          frame.rewrittenCopies.add(key);
        }
        frame.writeCounts.set(key, (frame.writeCounts.get(key) ?? 0) + 1);
      }
    },
    enumerable: true,
    configurable: true,
  });
}

function restorePlainDataProperties(
  instance: Record<string, unknown>,
  frame: ActiveWriteTrackerFrame,
): void {
  if (frame.installedOn !== instance) return;
  for (const key of frame.keysToTrack) {
    const desc = Object.getOwnPropertyDescriptor(instance, key);
    if (!desc || typeof desc.set !== 'function') {
      continue;
    }
    // Count the copy only if its normalization is still the final write.
    // A later subclass initializer can replace even a normalized parent value.
    if (frame.rewrittenCopies?.has(key)) {
      frame.writeCounts.set(key, (frame.writeCounts.get(key) ?? 0) + 1);
    }
    if (frame.values.has(key)) {
      Object.defineProperty(instance, key, {
        value: frame.values.get(key),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      delete instance[key];
    }
  }
}

function collectAllDeclaredModelFieldsSync(
  registered: RegisteredClass | undefined,
  newTarget: Function,
): Set<string> {
  const keys = new Set<string>();
  const addFrom = (reg: RegisteredClass | undefined) => {
    if (!reg) return;
    for (const k of reg.fields?.keys() ?? []) keys.add(k);
    for (const k of reg.inheritedFields?.keys() ?? []) keys.add(k);
  };
  addFrom(registered);
  let proto = Object.getPrototypeOf(newTarget);
  while (typeof proto === 'function' && proto !== Function.prototype) {
    if (
      Object.hasOwn(proto, FRAMEWORK_BASE_SYMBOL) ||
      proto.name === 'SmrtObject'
    ) {
      break;
    }
    addFrom(getClassByConstructor(proto as unknown as SmrtObjectConstructor));
    proto = Object.getPrototypeOf(proto);
  }
  if (registered) {
    const classes = getClasses();
    let parentName = registered.extends;
    const visited = new Set<string>();
    while (parentName && !visited.has(parentName)) {
      visited.add(parentName);
      const parent = classes.get(parentName);
      if (!parent) break;
      addFrom(parent);
      parentName = parent.extends;
    }
  }
  return keys;
}

function extractNativeConstructorBody(classSource: string): string | null {
  const ctorMatch = /\bconstructor\s*\(/.exec(classSource);
  if (!ctorMatch) return null;
  let i = ctorMatch.index + ctorMatch[0].length;
  let parenDepth = 1;
  const len = classSource.length;
  while (i < len && parenDepth > 0) {
    const ch = classSource[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      i++;
      while (i < len && classSource[i] !== q) {
        i += classSource[i] === '\\' ? 2 : 1;
      }
      i++;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth--;
    i++;
  }
  while (i < len && classSource[i] !== '{') i++;
  if (i >= len) return null;
  const bodyStart = i + 1;
  let braceDepth = 1;
  i = bodyStart;
  while (i < len && braceDepth > 0) {
    const ch = classSource[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      i++;
      while (i < len && classSource[i] !== q) {
        i += classSource[i] === '\\' ? 2 : 1;
      }
      i++;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth--;
    i++;
  }
  return classSource.slice(bodyStart, Math.max(bodyStart, i - 1));
}

function getConstructorAssignedProps(
  newTarget: Function,
  baseCtor: Function,
  options: { requireOptionReference?: boolean; ownOnly?: boolean } = {},
): ReadonlySet<string> {
  const requireOptionRef = options.requireOptionReference === true;
  const cache = options.ownOnly
    ? ownConstructorAssignedCache
    : nativeConstructorAssignedCache;
  if (!requireOptionRef) {
    const cached = cache.get(newTarget);
    if (cached) return cached;
  }
  const assigned = new Set<string>();
  let cursor: unknown = newTarget;
  while (
    typeof cursor === 'function' &&
    cursor !== baseCtor &&
    cursor !== Function.prototype &&
    !Object.hasOwn(cursor, FRAMEWORK_BASE_SYMBOL)
  ) {
    try {
      const body = extractNativeConstructorBody(
        Function.prototype.toString.call(unwrapSmrtConstructor(cursor)),
      );
      if (body) {
        for (const m of body.matchAll(
          /\bthis\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*((?:\|\||&&|\?\?)?=)(?!=)/g,
        )) {
          const propName = m[1];
          const op = m[2];
          const afterEq = body.slice(m.index + m[0].length);
          if (op === '=') {
            const verbatimMatch =
              /^\s*(?:options|opts|params|config)\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:[;,}\r\n]|$)/.exec(
                afterEq,
              );
            if (verbatimMatch?.[1] === propName) {
              continue;
            }
          }
          if (requireOptionRef) {
            const statementEnd = afterEq.search(/[;\r\n]/);
            const rhs =
              statementEnd === -1 ? afterEq : afterEq.slice(0, statementEnd);
            if (!/\b(?:options|opts|params|config)\b/.test(rhs)) {
              continue;
            }
          }
          assigned.add(propName);
        }
      }
    } catch {
      // Ignore non-inspectable functions.
    }
    if (options.ownOnly) break;
    cursor = Object.getPrototypeOf(cursor);
  }
  if (!requireOptionRef) {
    cache.set(newTarget, assigned);
  }
  return assigned;
}

function getNativeConstructorAssignedProps(
  newTarget: Function,
  baseCtor: Function,
): ReadonlySet<string> {
  return getConstructorAssignedProps(newTarget, baseCtor);
}

function probeSmrtClassConstructor(
  rawTarget: Function,
  newTarget: Function = rawTarget,
): ClassConstructorProbeResult | null {
  if (classProbeCache.has(newTarget)) {
    return classProbeCache.get(newTarget) ?? null;
  }
  const baseCtor = findSmrtObjectBaseConstructor(rawTarget);
  if (!baseCtor || rawTarget.length > 1) {
    classProbeCache.set(newTarget, null);
    return null;
  }

  try {
    const baseInternalKeys = getBaseInternalKeys(baseCtor);
    const registered = getClassByConstructor(
      newTarget as unknown as SmrtObjectConstructor,
    );
    const declaredKeys = collectAllDeclaredModelFieldsSync(
      registered,
      newTarget,
    );
    const assignedProps = getConstructorAssignedProps(newTarget, baseCtor, {
      requireOptionReference: true,
    });
    const probeReadOptions = new Set<string>();
    const probeSeed: Record<PropertyKey, unknown> = {
      _extractingFields: true,
      _skipRegistration: true,
      _skipLoad: true,
      [PROBING_CONSTRUCTOR_DEFAULTS]: true,
    };
    const probeOptions = new Proxy(probeSeed, {
      get(target, prop, receiver) {
        if (
          typeof prop === 'string' &&
          !Object.hasOwn(target, prop) &&
          assignedProps.has(prop)
        ) {
          probeReadOptions.add(prop);
        }
        return Reflect.get(target, prop, receiver);
      },
      has(target, prop) {
        if (
          typeof prop === 'string' &&
          !Object.hasOwn(target, prop) &&
          assignedProps.has(prop)
        ) {
          probeReadOptions.add(prop);
        }
        return Reflect.has(target, prop);
      },
    });
    const frame: ActiveWriteTrackerFrame = {
      newTarget,
      keysToTrack: declaredKeys,
      values: new Map(),
      writeCounts: new Map(),
      installedOn: null,
      ignoreWritesAfterOptionRead: probeReadOptions,
    };
    activeTrackerStack.push(frame);
    let probe: Record<string, unknown>;
    try {
      probe = Reflect.construct(rawTarget, [probeOptions], newTarget) as Record<
        string,
        unknown
      >;
    } finally {
      activeTrackerStack.pop();
    }
    restorePlainDataProperties(probe, frame);

    const defaults = new Map<string, unknown>();
    for (const key of Object.getOwnPropertyNames(probe)) {
      if (
        baseInternalKeys.has(key) ||
        isReservedInstanceField(key) ||
        key.startsWith('_') ||
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype'
      ) {
        continue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(probe, key);
      if (!descriptor || typeof descriptor.value === 'function') {
        continue;
      }
      defaults.set(key, descriptor.value);
    }
    const result: ClassConstructorProbeResult = {
      defaults,
      baselineWriteCounts: new Map(frame.writeCounts),
    };
    classProbeCache.set(newTarget, result);
    return result;
  } catch {
    classProbeCache.set(newTarget, null);
    return null;
  }
}

export function getSmrtClassInitializerDefaults(
  rawTarget: Function,
  newTarget: Function = rawTarget,
): ReadonlyMap<string, unknown> | null {
  return probeSmrtClassConstructor(rawTarget, newTarget)?.defaults ?? null;
}

/**
 * Return any fields normalized into a distinct representation by a custom
 * model constructor so `SmrtObject.initialize()` does not overwrite them with
 * the unnormalized raw option input.
 */
export function getConstructorNormalizedSnapshot(
  instance: object,
): ReadonlyMap<string, unknown> | undefined {
  return constructorNormalizedSnapshots.get(instance);
}

const BLOCKED_OPTION_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'id',
  'slug',
  'context',
  'created_at',
  'updated_at',
]);

function hydrateConstructorOptions(
  instance: Record<string, unknown>,
  rawOptions: Record<string, unknown>,
  rawTarget: Function,
  newTarget: Function,
  baseCtor: Function,
  tBefore: number,
  tAfter: number,
  callWriteCounts: ReadonlyMap<string, number> | undefined,
  callReadOptions: ReadonlySet<string> | undefined,
): void {
  if (rawOptions._extractingFields === true) {
    return;
  }

  if (rawOptions.created_at !== undefined && instance.created_at === null) {
    instance.created_at = rawOptions.created_at;
  }
  if (rawOptions.updated_at !== undefined && instance.updated_at === null) {
    instance.updated_at = rawOptions.updated_at;
  }
  if (typeof rawOptions._meta_type === 'string') {
    instance._meta_type = rawOptions._meta_type;
  }

  const probeResult = probeSmrtClassConstructor(rawTarget, newTarget);
  const defaults = probeResult?.defaults ?? null;
  const baselineWriteCounts = probeResult?.baselineWriteCounts;
  const registered = getClassByConstructor(
    newTarget as unknown as SmrtObjectConstructor,
  );
  const rowValues = getRowValues(rawOptions);
  const basePrototype = baseCtor.prototype as object | undefined;

  const keysToHydrate = rowValues
    ? new Set([...Object.keys(rawOptions), ...Object.keys(rowValues)])
    : Object.keys(rawOptions);

  for (const key of keysToHydrate) {
    if (
      BLOCKED_OPTION_KEYS.has(key) ||
      isReservedInstanceField(key) ||
      key.startsWith('_')
    ) {
      continue;
    }

    const inRegistry = isDeclaredModelFieldSync(registered, newTarget, key);
    const setterDescriptor = !inRegistry
      ? findSubclassSetterDescriptor(instance, key, basePrototype)
      : undefined;

    // Strictly restrict automatic option hydration to declared public model
    // fields (manifest / `@field()` / `@meta()` / relationship decorators) and
    // explicit subclass setters — never probe-discovered protected/private
    // instance state such as `Content.references` (#6626 review).
    if (!inRegistry && !setterDescriptor) {
      continue;
    }

    if (isServiceOptionKey(key) && !inRegistry) {
      continue;
    }

    const isServiceRowValue = Boolean(rowValues && isServiceOptionKey(key));
    const optionValue = isServiceRowValue ? rowValues?.[key] : rawOptions[key];
    if (optionValue === undefined) {
      continue;
    }

    const baselineWrites = baselineWriteCounts?.get(key) ?? 0;
    const actualWrites = callWriteCounts?.get(key) ?? 0;
    const explicitlyAssignedInThisCall =
      baselineWrites > 0
        ? actualWrites > baselineWrites
        : actualWrites > 0 ||
          (!isServiceRowValue &&
            callReadOptions?.has(key) === true &&
            getNativeConstructorAssignedProps(newTarget, baseCtor).has(key));

    const inDefaults = defaults?.has(key) === true;
    if (explicitlyAssignedInThisCall || (inDefaults && defaults)) {
      const current = instance[key];
      const defaultVal = defaults?.get(key);
      if (
        explicitlyAssignedInThisCall ||
        (!Object.is(current, optionValue) &&
          !valuesMatchInitializerDefault(current, defaultVal, tBefore, tAfter))
      ) {
        // A custom constructor body explicitly assigned `this[key]` during this
        // call (including coercions whose result equals the field initializer
        // default, such as `new Event({ placeId: '' })` -> `null`). Snapshot it
        // when it differs from the raw option input so `initialize()` preserves
        // the normalized value too.
        if (!Object.is(current, optionValue)) {
          let snapshot = constructorNormalizedSnapshots.get(instance);
          if (!snapshot) {
            snapshot = new Map();
            constructorNormalizedSnapshots.set(instance, snapshot);
          }
          snapshot.set(key, current);
        }
        continue;
      }
    }

    const descriptor =
      setterDescriptor ?? findHydrationPropertyDescriptor(instance, key);
    if (!descriptor || descriptor.set || descriptor.writable === true) {
      instance[key] = cloneHydrationValue(optionValue);
    }
  }
}

function hasWrappedDescendant(
  newTarget: Function,
  currentWrapped: Function,
): boolean {
  let cursor: unknown = newTarget;
  while (typeof cursor === 'function' && cursor !== currentWrapped) {
    if (isWrappedSmrtConstructor(cursor)) {
      return true;
    }
    cursor = Object.getPrototypeOf(cursor);
  }
  return false;
}

const DECORATOR_HELPER_FN_RE =
  /(?:^|[.\s(])(?:__decorate(?:Class)?|_decorate|_ts_decorate|__esDecorate|_applyDecs\w*|Reflect\.decorate|DecorateConstructor)(?:\$\d+)?\b/;

/**
 * True when `smrt(config)(ctor, decoratorContext)` is invoked by `@smrt()`
 * decorator syntax (Stage-3 `ClassDecoratorContext` or a legacy decorator
 * runtime helper such as `__decorate` / `@oxc-project/runtime` / `tslib`),
 * where the compiler reassigns the class binding to the returned constructor.
 *
 * Returns `false` for direct imperative calls (`smrt(config)(MyClass);`) where
 * callers discard the return value and expect `MyClass` reference identity to
 * remain untouched (#4931, #6626).
 */
export function isInvokedThroughClassDecorator(
  decoratorContext?: unknown,
): boolean {
  if (
    decoratorContext &&
    typeof decoratorContext === 'object' &&
    (decoratorContext as { kind?: unknown }).kind === 'class'
  ) {
    return true;
  }
  const stack = new Error().stack;
  if (!stack) return false;
  // lines[0] = "Error", lines[1] = isInvokedThroughClassDecorator,
  // lines[2] = smrt(config) decorator closure, lines[3..6] = immediate caller frames
  // (which may include `Array.reduceRight (<anonymous>)` between the decorator
  // closure and `@oxc-project/runtime` / `tslib` `_decorate`).
  const callerFrames = stack.split('\n').slice(3, 7);
  for (const frame of callerFrames) {
    const normalized = frame.replace(/\\/g, '/');
    if (
      isDecoratorRuntimeFramePath(normalized) ||
      DECORATOR_HELPER_FN_RE.test(frame)
    ) {
      return true;
    }
    // Built-in `<anonymous>` frames (e.g. `Array.reduceRight (<anonymous>)`) sit
    // between the decorator closure and the helper; any concrete non-helper file
    // frame means `smrt(config)(Ctor)` was called imperatively from user code.
    if (
      !normalized.includes('(<anonymous>)') &&
      /(?:file:\/\/|\b[A-Za-z]:\/|\/)[^:\s)]+:\d+:\d+/.test(normalized)
    ) {
      return false;
    }
  }
  return false;
}

/**
 * Wrap a `@smrt()` `SmrtObject` subclass constructor so `options` values
 * automatically survive ES2022 class field initializers (`useDefineForClassFields`)
 * without requiring per-subclass `if (options.x !== undefined)` boilerplate.
 *
 * Returns `ctor` unchanged for `SmrtCollection` or non-`SmrtObject` classes,
 * and is idempotent if `ctor` is already wrapped.
 */
export function wrapSmrtObjectConstructor<T extends Function>(ctor: T): T {
  if (isWrappedSmrtConstructor(ctor)) {
    return ctor;
  }
  const rawCtor = unwrapSmrtConstructor(ctor);
  const baseCtor = findSmrtObjectBaseConstructor(rawCtor);
  if (!baseCtor) {
    return ctor;
  }

  const proxy = new Proxy(rawCtor, {
    construct(target, args, newTarget) {
      const firstArg = args[0];
      if (
        firstArg &&
        typeof firstArg === 'object' &&
        PROBING_CONSTRUCTOR_DEFAULTS in (firstArg as object)
      ) {
        return Reflect.construct(target, args, newTarget);
      }

      const isOutermost = !hasWrappedDescendant(newTarget, proxy);
      const hasPlainOptions =
        isOutermost &&
        Boolean(firstArg) &&
        typeof firstArg === 'object' &&
        !Array.isArray(firstArg) &&
        (firstArg as Record<string, unknown>)._extractingFields !== true;

      let frame: ActiveWriteTrackerFrame | undefined;
      let readOptions: Set<string> | undefined;
      let callArgs = args;

      if (hasPlainOptions) {
        const rawOpts = firstArg as Record<string, unknown>;
        // Ensure baseline probe is warm before pushing the per-call tracker
        // so probe construction does not collide with activeTrackerStack.
        probeSmrtClassConstructor(target, newTarget);
        const registered = getClassByConstructor(
          newTarget as unknown as SmrtObjectConstructor,
        );
        const keysToTrack = new Set<string>();
        for (const key of Object.keys(rawOpts)) {
          if (
            rawOpts[key] !== undefined &&
            !BLOCKED_OPTION_KEYS.has(key) &&
            !isReservedInstanceField(key) &&
            !key.startsWith('_') &&
            isDeclaredModelFieldSync(registered, newTarget, key)
          ) {
            keysToTrack.add(key);
          }
        }
        if (keysToTrack.size > 0) {
          frame = {
            newTarget,
            keysToTrack,
            values: new Map(),
            writeCounts: new Map(),
            installedOn: null,
            rawOptions: rawOpts,
          };
          readOptions = new Set<string>();
          const trackedOpts = new Proxy(rawOpts, {
            get(obj, prop, receiver) {
              if (typeof prop === 'string') readOptions?.add(prop);
              return Reflect.get(obj, prop, receiver);
            },
            has(obj, prop) {
              if (typeof prop === 'string') readOptions?.add(prop);
              return Reflect.has(obj, prop);
            },
          });
          callArgs = [trackedOpts, ...args.slice(1)];
        }
      }

      if (frame) activeTrackerStack.push(frame);
      const tBefore = Date.now();
      let instance: Record<string, unknown>;
      try {
        instance = Reflect.construct(target, callArgs, newTarget) as Record<
          string,
          unknown
        >;
      } finally {
        if (frame) activeTrackerStack.pop();
      }
      const tAfter = Date.now();

      if (!isOutermost) {
        // A child initializer overwriting a parent's verbatim copy is not a
        // normalization, even if the parent also read that copy (#6770).
        const outer = activeTrackerStack.at(-1);
        if (outer?.installedOn === instance) {
          outer.completedBase = target;
          // A native field replaces the tracking accessor. Restore it after
          // the parent's constructor so we can see a second defineProperty,
          // even when the child installs exactly the same value (#6770).
          for (const key of getConstructorAssignedProps(target, baseCtor, {
            ownOnly: true,
          })) {
            if (!outer.keysToTrack.has(key)) continue;
            const desc = Object.getOwnPropertyDescriptor(instance, key);
            if (desc?.writable && desc.enumerable && desc.configurable) {
              outer.nativeParentKeys ??= new Set();
              outer.nativeParentKeys.add(key);
              outer.values.set(key, desc.value);
              trackConstructorField(instance, key, outer);
            }
          }
        }
      }

      if (frame) {
        if (frame.nativeParentKeys) {
          const ownAssignments = getConstructorAssignedProps(
            newTarget,
            baseCtor,
            { ownOnly: true },
          );
          for (const key of frame.nativeParentKeys) {
            const desc = Object.getOwnPropertyDescriptor(instance, key);
            if (desc && 'value' in desc && !ownAssignments.has(key)) {
              readOptions?.delete(key);
            }
          }
        }
        restorePlainDataProperties(instance, frame);
        if (instance.options === callArgs[0]) {
          instance.options = firstArg;
        }
      }

      // Only run option hydration once at the outermost `@smrt()` constructor
      // after all subclass field initializers and constructor bodies complete.
      if (hasPlainOptions) {
        hydrateConstructorOptions(
          instance,
          firstArg as Record<string, unknown>,
          target,
          newTarget,
          baseCtor,
          tBefore,
          tAfter,
          frame?.writeCounts,
          readOptions,
        );
      }

      return instance;
    },
    get(target, prop, receiver) {
      if (prop === 'toString') {
        const fn = Reflect.get(target, prop, target);
        if (fn === Function.prototype.toString) {
          return Function.prototype.toString.bind(target);
        }
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as T;

  registerSmrtConstructorWrapper(rawCtor, proxy);
  const protoHolder = rawCtor as { prototype?: unknown };
  if (protoHolder.prototype && typeof protoHolder.prototype === 'object') {
    Object.defineProperty(protoHolder.prototype, 'constructor', {
      value: proxy,
      writable: true,
      configurable: true,
    });
  }

  return proxy;
}
