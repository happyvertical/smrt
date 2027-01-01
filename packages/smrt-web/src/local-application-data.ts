import {
  type ApplicationData,
  type ApplicationView,
  createApplicationDataOwner,
} from './application-data.js';

/** Stable host identifiers. Execution survives changes to the launch URL and storage location. */
export interface LocalApplicationIdentity {
  readonly app: string;
  readonly execution: string;
  readonly tenant: string;
  readonly actor: string;
  readonly authorization: string;
  readonly contract: string;
  readonly learner?: string;
}

type LocalResult = Exclude<
  Awaited<ReturnType<ApplicationView<unknown, unknown>['load']>>,
  { kind: 'offline' }
>;

/** The host must authorize the current scope and resource on every call, including conditional reads. */
export interface LocalApplicationService {
  load(request: {
    readonly scope: LocalApplicationIdentity;
    readonly name: string;
    readonly version: string;
    readonly params: unknown;
    readonly signal: AbortSignal;
    readonly revision?: string;
  }): Promise<LocalResult>;
}

function snapshotIdentity(
  input: LocalApplicationIdentity,
): LocalApplicationIdentity {
  const keys = [
    'app',
    'execution',
    'tenant',
    'actor',
    'authorization',
    'contract',
    'learner',
  ];
  const invalid = new TypeError('Invalid local application identity');
  if (!input || typeof input !== 'object') throw invalid;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) throw invalid;
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (
      typeof key !== 'string' ||
      !keys.includes(key) ||
      !field?.enumerable ||
      !('value' in field)
    ) {
      throw invalid;
    }
  }
  const { app, execution, tenant, actor, authorization, contract, learner } =
    input;
  return Object.freeze({
    app,
    execution,
    tenant,
    actor,
    authorization,
    contract,
    ...(learner !== undefined && { learner }),
  });
}

/** Dispatch protected views exclusively through the local service. The host owns storage and writes. */
export function createLocalApplicationData(
  identity: LocalApplicationIdentity,
  service: LocalApplicationService,
): ApplicationData {
  const scope = snapshotIdentity(identity);
  const { execution, actor, ...rest } = scope;
  const load = service.load.bind(service);
  return createApplicationDataOwner(
    { ...rest, mode: 'local', server: execution, principal: actor },
    {
      create() {
        throw new Error('Local application data requires service operations');
      },
      clear() {},
    },
    {
      localLoad: (name, version, params, { signal, revision }) =>
        load({ scope, name, version, params, signal, revision }),
    },
  );
}
