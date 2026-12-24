type DecoratorMetadataStore = Record<PropertyKey, unknown>;

const PENDING_FIELD_DECORATORS_KEY = Symbol.for(
  '@happyvertical/smrt-core/pending-field-decorators',
);
const standardDecoratorRegistrations = new WeakMap<
  Function,
  WeakSet<DecoratorRegistration>
>();

type PendingDecoratorRegistration = {
  register: DecoratorRegistration;
};

/**
 * Applies one decorator to `ctor`, the class being registered. `owner` is the
 * class whose body holds the decorated member: `ctor` itself or a class it
 * extends, and `undefined` when that cannot be established.
 */
type DecoratorRegistration = (ctor: Function, owner?: Function) => void;

export type LegacyPropertyDecoratorTarget = {
  constructor?: Function & {
    name?: string;
  };
};

export type CompatiblePropertyDecoratorContext<This, Value> =
  | string
  | symbol
  | ClassFieldDecoratorContext<This, Value>;

export interface CompatiblePropertyDecorator<This = unknown, Value = unknown> {
  (target: object, propertyKey: string | symbol): void;
  (value: undefined, context: ClassFieldDecoratorContext<This, Value>): void;
}

/**
 * A method decorator that works under BOTH decorator implementations, the same
 * way {@link CompatiblePropertyDecorator} does for class fields.
 *
 * Legacy (TypeScript `experimentalDecorators`, and the Oxc legacy mode this
 * repo builds with) calls `(target, propertyKey, descriptor)`, where `target`
 * is the prototype for an instance method and the constructor for a static
 * one. TC39 standard decorators call `(value, context)`. Returning `void` from
 * either leaves the method untouched, which is all a metadata-only decorator
 * needs (#2686).
 */
/**
 * The constraint `ClassMethodDecoratorContext<This, Value>` imposes on its
 * `Value`, restated so this module's own generics can satisfy it. Any narrower
 * spelling (`...args: never`, `unknown[]`) is rejected by the lib type, and a
 * method decorator has to accept every method signature anyway.
 */
// biome-ignore lint/suspicious/noExplicitAny: mirrors the lib's own `ClassMethodDecoratorContext` constraint; a narrower type does not satisfy it. Same rationale as `SmrtObjectConstructor` in registry/types.ts. S4 #1579.
type AnyMethodOf<This> = (this: This, ...args: any) => any;

// biome-ignore lint/suspicious/noExplicitAny: see AnyMethodOf above. S4 #1579.
type AnyMethod = (this: any, ...args: any) => any;

export type CompatibleMethodDecoratorContext<
  This,
  Value extends AnyMethodOf<This>,
> = string | symbol | ClassMethodDecoratorContext<This, Value>;

export interface CompatibleMethodDecorator<
  This = unknown,
  Value extends AnyMethodOf<This> = AnyMethod,
> {
  (
    target: object,
    propertyKey: string | symbol,
    descriptor?: PropertyDescriptor,
  ): void;
  (value: Value, context: ClassMethodDecoratorContext<This, Value>): void;
}

function getDecoratorConstructor(target: unknown): Function | undefined {
  if (typeof target === 'function') {
    return target;
  }

  if (target && typeof target === 'object') {
    return (target as LegacyPropertyDecoratorTarget).constructor;
  }

  return undefined;
}

function markStandardDecoratorRegistration(
  target: unknown,
  register: DecoratorRegistration,
): boolean {
  const ctor = getDecoratorConstructor(target);
  if (!ctor) {
    return false;
  }

  const registeredCallbacks =
    standardDecoratorRegistrations.get(ctor) ?? new WeakSet();
  if (registeredCallbacks.has(register)) {
    return false;
  }

  registeredCallbacks.add(register);
  standardDecoratorRegistrations.set(ctor, registeredCallbacks);
  return true;
}

function getDecoratorMetadata(
  contextOrMetadata:
    | ClassFieldDecoratorContext<unknown, unknown>
    | ClassMethodDecoratorContext<unknown, AnyMethod>
    | ClassDecoratorContext
    | DecoratorMetadataStore
    | undefined,
): DecoratorMetadataStore | undefined {
  if (!contextOrMetadata || typeof contextOrMetadata !== 'object') {
    return undefined;
  }

  if ('metadata' in contextOrMetadata) {
    const { metadata } = contextOrMetadata as {
      metadata?: DecoratorMetadataStore;
    };
    return metadata && typeof metadata === 'object' ? metadata : undefined;
  }

  return contextOrMetadata;
}

function getClassDecoratorMetadata(
  target: Function,
  decoratorContext?: ClassDecoratorContext,
): DecoratorMetadataStore | undefined {
  const metadataFromContext = getDecoratorMetadata(decoratorContext);
  if (metadataFromContext) {
    return metadataFromContext;
  }

  const metadataSymbol = (Symbol as typeof Symbol & { metadata?: symbol })
    .metadata;
  if (!metadataSymbol) {
    return undefined;
  }

  const metadata = (target as unknown as Record<PropertyKey, unknown>)[
    metadataSymbol
  ];
  return metadata && typeof metadata === 'object'
    ? (metadata as DecoratorMetadataStore)
    : undefined;
}

/**
 * The queue of the class `metadata` belongs to. A class's metadata inherits
 * from its parent's, so a plain lookup would find the parent's queue, and a
 * subclass's decorators would then reach every sibling.
 */
function ownPendingDecorators(
  metadata: DecoratorMetadataStore,
): PendingDecoratorRegistration[] | undefined {
  return Object.hasOwn(metadata, PENDING_FIELD_DECORATORS_KEY)
    ? (metadata[PENDING_FIELD_DECORATORS_KEY] as PendingDecoratorRegistration[])
    : undefined;
}

function queuePendingFieldDecorator(
  metadata: DecoratorMetadataStore,
  register: DecoratorRegistration,
): void {
  const pendingDecorators = ownPendingDecorators(metadata) ?? [];

  pendingDecorators.push({ register });
  metadata[PENDING_FIELD_DECORATORS_KEY] = pendingDecorators;
}

/** The class `target` extends whose own decorator metadata is `metadata`. */
function ancestorOwningMetadata(
  target: Function,
  metadata: DecoratorMetadataStore,
): Function | undefined {
  // Builds that do not polyfill `Symbol.metadata` use the registered symbol.
  const keys = [
    (Symbol as typeof Symbol & { metadata?: symbol }).metadata,
    Symbol.for('Symbol.metadata'),
  ].filter((key) => key !== undefined);
  let ancestor: unknown = Object.getPrototypeOf(target);
  while (typeof ancestor === 'function') {
    for (const key of keys) {
      if (Object.getOwnPropertyDescriptor(ancestor, key)?.value === metadata) {
        return ancestor;
      }
    }
    ancestor = Object.getPrototypeOf(ancestor);
  }
  return undefined;
}

/**
 * The class whose body declares the method `name` decorated as `value`,
 * looked up from an instance (or, for a static method, a subclass) of it.
 * A method replaced by a further decorator no longer matches `value`; the
 * owner is then known only when a single class in the chain has the name.
 */
function classDeclaringMethod(
  receiver: unknown,
  name: string | symbol,
  value: unknown,
): Function | undefined {
  const named: object[] = [];
  let holder: unknown =
    typeof receiver === 'function'
      ? receiver
      : Object.getPrototypeOf(receiver as object);
  while (holder && holder !== Object.prototype) {
    const own = Object.getOwnPropertyDescriptor(holder, name);
    if (own) {
      if (own.value === value) return getDecoratorConstructor(holder);
      named.push(holder);
    }
    holder = Object.getPrototypeOf(holder);
  }
  return named.length === 1 ? getDecoratorConstructor(named[0]) : undefined;
}

export function resolveDecoratorClassName(target: unknown): string | undefined {
  if (typeof target === 'function') {
    return target.name;
  }

  if (target && typeof target === 'object') {
    return (target as LegacyPropertyDecoratorTarget).constructor?.name;
  }

  return undefined;
}

export function applyPendingDecoratorRegistrations(
  target: Function,
  decoratorContext?: ClassDecoratorContext,
): void {
  const metadata = getClassDecoratorMetadata(target, decoratorContext);
  if (!metadata) {
    return;
  }

  // A parent with no class decorator never applies its own queue, so each
  // subclass applies it, parents first, and leaves it for the next one.
  // Without a decorator context the metadata may be one the class inherited.
  const ownsMetadata =
    getDecoratorMetadata(decoratorContext) !== undefined ||
    ancestorOwningMetadata(target, metadata) === undefined;
  const queues: Array<{
    owner: Function | undefined;
    pending: PendingDecoratorRegistration[];
  }> = [];
  let store: DecoratorMetadataStore | null = metadata;
  while (store) {
    const pending = ownPendingDecorators(store);
    if (pending) {
      queues.unshift({
        owner:
          store === metadata && ownsMetadata
            ? target
            : ancestorOwningMetadata(target, store),
        pending,
      });
    }
    store = Object.getPrototypeOf(store) as DecoratorMetadataStore | null;
  }

  for (const { owner, pending } of queues) {
    for (const { register } of pending) {
      if (markStandardDecoratorRegistration(target, register)) {
        register(target, owner);
      }
    }
  }

  if (ownsMetadata) {
    Reflect.deleteProperty(metadata, PENDING_FIELD_DECORATORS_KEY);
  }
}

/**
 * Register a method decorator's metadata under the decorated class's name,
 * under whichever decorator implementation is running.
 *
 * The class-field twin below is the model, but the two cannot share one
 * function: their legacy signatures differ (a method decorator receives a
 * property descriptor as a third argument), and a static method's legacy
 * `target` is the CONSTRUCTOR while an instance method's is the prototype —
 * `getDecoratorConstructor` already handles both, which is why the receiver
 * resolution is shared even though the entry point is not.
 *
 * Registration is keyed by the CONSTRUCTOR, not by its name: two packages may
 * legitimately declare a class with the same simple name (`Account` exists in
 * both `smrt-ledgers` and `smrt-messages`), and the kernel forbids inferring
 * ownership from simple names. A name-keyed store would let one package's
 * `@method({ expose: false })` withhold the other's identically-named action.
 *
 * `registerMethodDecorator` receives the class being registered and, last, the
 * class whose body declares the method (`undefined` when a standard build
 * cannot tell). They differ when a subclass applies the decorators of a parent
 * that has no class decorator, or is constructed before that parent. A
 * decorator that writes state subclasses inherit must write it to the owner.
 *
 * Metadata-only: nothing is wrapped and nothing is returned, so the decorated
 * method keeps its identity and remains directly callable (#2686).
 */
export function registerCompatibleMethodDecorator<
  This,
  Value extends AnyMethodOf<This>,
>(
  targetOrValue: LegacyPropertyDecoratorTarget | Value | undefined,
  propertyKeyOrContext: CompatibleMethodDecoratorContext<This, Value>,
  registerMethodDecorator: (
    ctor: Function,
    methodName: string,
    isStatic: boolean,
    owner?: Function,
  ) => void,
): void {
  if (
    typeof propertyKeyOrContext === 'string' ||
    typeof propertyKeyOrContext === 'symbol'
  ) {
    // Legacy decorators hand a STATIC method its constructor and an instance
    // method its prototype. That distinction IS the method's receiver, and
    // nothing downstream can recover it in an unscanned runtime, so capture it
    // here (#2686).
    const ctor = getDecoratorConstructor(targetOrValue);
    if (ctor) {
      registerMethodDecorator(
        ctor,
        String(propertyKeyOrContext),
        typeof targetOrValue === 'function',
        ctor,
      );
    }
    return;
  }

  const context = propertyKeyOrContext;
  const methodName = String(context.name);
  // Standard decorators state the receiver outright.
  const isStatic = context.static === true;
  const register: DecoratorRegistration = (ctor, owner) =>
    registerMethodDecorator(ctor, methodName, isStatic, owner);
  const metadata = getDecoratorMetadata(context);

  if (metadata) {
    queuePendingFieldDecorator(metadata, register);
    return;
  }

  context.addInitializer?.(function registerSmrtMethodDecorator(this: unknown) {
    // A static method's initializer runs with the constructor as `this`; an
    // instance method's runs with the instance. `getDecoratorConstructor`
    // reads the constructor in the latter case, so both land on the same class.
    if (!markStandardDecoratorRegistration(this, register)) {
      return;
    }

    const ctor = getDecoratorConstructor(this);
    if (ctor) {
      register(ctor, classDeclaringMethod(this, context.name, targetOrValue));
    }
  });
}

export function registerCompatibleFieldDecorator<This, Value>(
  targetOrValue: LegacyPropertyDecoratorTarget | undefined,
  propertyKeyOrContext: CompatiblePropertyDecoratorContext<This, Value>,
  registerFieldDecorator: (
    className: string,
    propertyKey: string,
    ctor?: Function,
  ) => void,
): void {
  if (
    typeof propertyKeyOrContext === 'string' ||
    typeof propertyKeyOrContext === 'symbol'
  ) {
    const className = resolveDecoratorClassName(targetOrValue);
    if (className) {
      registerFieldDecorator(
        className,
        String(propertyKeyOrContext),
        getDecoratorConstructor(targetOrValue),
      );
    }
    return;
  }

  const context = propertyKeyOrContext;
  const propertyKey = String(context.name);
  // The shared queue passes the CONSTRUCTOR (the method arm needs an identity a
  // simple name cannot provide). Keep that identity for field metadata too:
  // the legacy name-keyed store remains for compatibility, while consumers that
  // need constructor isolation can retain the exact owner.
  const register = (ctor: Function) => {
    if (ctor.name) registerFieldDecorator(ctor.name, propertyKey, ctor);
  };
  const metadata = getDecoratorMetadata(context);

  if (metadata) {
    queuePendingFieldDecorator(metadata, register);
    return;
  }

  context.addInitializer?.(function registerSmrtDecorator() {
    if (!markStandardDecoratorRegistration(this, register)) {
      return;
    }

    const ctor = getDecoratorConstructor(this);
    if (ctor) {
      register(ctor);
    }
  });
}
