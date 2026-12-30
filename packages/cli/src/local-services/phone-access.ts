// Phone access (#6447): the owner lets a paired phone reach this desktop over
// the home network, their own tailnet or a relay. `@happyvertical/smrt-desktop/lan`
// owns the listener, the pinned identity, the pairing tickets and the paired
// phones; this module owns the owner's choice, when it starts and stops, and
// the one entitlement read. Local profile only. Off by default: nothing then
// listens beyond loopback and nothing connects out.
//
// A pairing ticket is a credential. It is returned by `createTicket` to the
// owner's page only and is never logged, stored or given to a tool.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import type { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type {
  LanRequestHandler,
  PairingTicket,
  PhoneAccess,
} from '@happyvertical/smrt-desktop/lan';
import type { RelayRegistrationKey } from '@happyvertical/smrt-desktop/remote';
import type {
  PhoneAccessProblem,
  PhoneAccessRefusalCode,
  PhoneAccessState,
} from '@happyvertical/smrt-types';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';
import type { BackupPlace } from './backup-store.js';
import { grantedFeatures, REMOTE_ACCESS_FEATURE } from './feature-grants.js';
import type {
  InstallationOwnerCheck,
  PhoneSessions,
} from './phone-sessions.js';
import {
  isNotOffered,
  type LocalServiceCaller,
  type LocalServiceOwner,
  LocalServiceRefusal,
  mayUseServiceTools,
  serviceJson,
} from './refusal.js';
import {
  localServiceAccount,
  onServiceAccountChange,
} from './service-account.js';

/** The first port tried. It is then saved: a paired phone returns to it. */
export const DEFAULT_PHONE_PORT = 47110;
export const PHONE_ACCESS_FILENAME = 'phone-access.json';
export const PHONE_ACCESS_PERMISSION = 'phone-access.customize';
/** The library's 5 minutes, stated here because the page renews before it. */
const TICKET_SECONDS = 300;

/** Call before the runtime starts: it seeds the owner's permissions then. */
export function registerPhoneAccessPermissions(): void {
  registerPermissionDefinitions([
    {
      slug: PHONE_ACCESS_PERMISSION,
      category: 'phone-access',
      name: 'Change phone access',
      description:
        'Turn phone access on or off, choose how phones connect and revoke phones',
    },
  ]);
}

export type { PhoneAccessProblem, PhoneAccessRefusalCode, PhoneAccessState };

const REFUSALS: Record<PhoneAccessRefusalCode, [number, string]> = {
  invalid: [400, 'send { enabled?, tailnetHost?, relayEnabled? }'],
  unavailable: [503, 'This server cannot serve phones.'],
  phone_access_off: [409, 'Phone access is not running.'],
  no_endpoint: [409, 'This computer has no address a phone can reach.'],
  tailnet_host_invalid: [
    400,
    'Enter only the name or address of this computer on the tailnet.',
  ],
  relay_not_offered: [409, 'The relay is not available for this app.'],
  desktop_elsewhere: [409, 'Another account holds this computer.'],
  too_many_desktops: [409, 'The account has no room for another computer.'],
  not_registered: [503, 'The service did not register this computer.'],
  phone_not_found: [404, 'This phone is not paired.'],
  not_saved: [500, 'The phone access settings could not be saved.'],
};

/** A refusal with a code the page translates; the text is for API clients. */
export class PhoneAccessRefusal extends LocalServiceRefusal {
  constructor(readonly code: PhoneAccessRefusalCode) {
    super(...REFUSALS[code]);
  }
}

/** The owner's choice, as stored. */
interface Saved {
  enabled: boolean;
  /** Null until phone access first ran. */
  port: number | null;
  tailnetHost: string | null;
  relayEnabled: boolean;
  /** What the entitlement lookup last said. */
  relayGranted: boolean;
}

const UNSET: Saved = {
  enabled: false,
  port: null,
  tailnetHost: null,
  relayEnabled: false,
  relayGranted: false,
};

const isPort = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 65_535;

function parseSaved(text: string): Saved {
  const value = JSON.parse(text) as Partial<Saved> & { v?: unknown };
  if (
    value?.v !== 1 ||
    typeof value.enabled !== 'boolean' ||
    typeof value.relayEnabled !== 'boolean' ||
    typeof value.relayGranted !== 'boolean' ||
    !(value.port === null || isPort(value.port)) ||
    !(value.tailnetHost === null || typeof value.tailnetHost === 'string')
  )
    throw new Error('not version 1 phone access settings');
  const { enabled, port, tailnetHost, relayEnabled, relayGranted } =
    value as Saved;
  return { enabled, port, tailnetHost, relayEnabled, relayGranted };
}

export interface PhoneAccessChanges {
  enabled?: boolean;
  tailnetHost?: string | null;
  relayEnabled?: boolean;
}

/** The three owner choices and nothing else, or a 400. */
export function parsePhoneAccessChanges(
  body: Record<string, unknown>,
): PhoneAccessChanges {
  const { enabled, tailnetHost, relayEnabled, ...rest } = body;
  const optional = (value: unknown, type: string) =>
    value === undefined || typeof value === type;
  if (
    Object.keys(rest).length > 0 ||
    Object.keys(body).length === 0 ||
    !optional(enabled, 'boolean') ||
    !optional(relayEnabled, 'boolean') ||
    !(tailnetHost === null || optional(tailnetHost, 'string'))
  )
    throw new PhoneAccessRefusal('invalid');
  return body as PhoneAccessChanges;
}

export interface PhoneAccessServiceOptions {
  /** The app's own directory for it: `lan` under the data root. */
  directory: string;
  /** This process's request handler; undefined under `vite dev`. */
  handler?: LanRequestHandler;
  /** The session each paired phone acts with: its person's. */
  sessions?: PhoneSessions;
  /** Whether a person owns this installation now. None: nobody pairs. */
  isOwner?: InstallationOwnerCheck;
  /** The product's relay, if it has one. */
  relay?: { url: string; ca?: string };
  /**
   * Whether the account includes the relay. Undefined while that cannot be
   * found out: the last answer then stands, and the relay checks for itself.
   */
  granted?: (tenantId: string) => Promise<boolean | undefined>;
  /**
   * The app's pages a paired phone may open besides `/api/mobile/`. None: no
   * page. See "Pages on the phone" in the smrt-desktop README.
   */
  pages?: readonly string[];
  /** Exact routes that require a device and an independent app bearer. */
  bundledRoutes?: readonly string[];
  /**
   * Tells the service that grants the relay which desktop this is. The relay
   * serves no phone before that, so a ticket waits for it. None: the product
   * registers its desktops itself.
   */
  register?: (key: RelayRegistrationKey) => Promise<void>;
  /** The first port tried. Default {@link DEFAULT_PHONE_PORT}. */
  port?: number;
  /** One line for the operator, never a ticket, a phone or a key. */
  warn?: (line: string) => void;
  /** Tests: one address to bind, and this machine's interfaces. */
  host?: string;
  interfaces?: typeof networkInterfaces;
}

export interface PhoneAccessService {
  /** Start again what the owner left on. Never rejects. */
  restore(): Promise<void>;
  state(tenantId: string): Promise<PhoneAccessState>;
  update(
    tenantId: string,
    changes: PhoneAccessChanges,
  ): Promise<PhoneAccessState>;
  /** Start again if it is not running, else try the relay again now. */
  retry(tenantId: string): Promise<PhoneAccessState>;
  /** The account was connected or disconnected. Never rejects. */
  accountChanged(tenantId: string): Promise<void>;
  /**
   * A new single-use pairing ticket, for a phone that acts as `owner`: an
   * owner of the installation, else a 403. A secret: see the module comment.
   */
  createTicket(owner: LocalServiceOwner): Promise<PairingTicket>;
  revoke(tenantId: string, phoneId: string): Promise<PhoneAccessState>;
  /** Stop serving phones; the owner's choice stays. Final for this process. */
  close(): Promise<void>;
}

const codeOf = (error: unknown) =>
  (error as { code?: unknown } | null)?.code as string | undefined;

function problemOf(error: unknown): PhoneAccessProblem {
  switch (codeOf(error)) {
    case 'lan_devices_unusable':
      return 'phones_damaged';
    case 'lan_identity_unusable':
      return 'identity_damaged';
    case 'EADDRINUSE':
      return 'port_in_use';
    default:
      return 'start_failed';
  }
}

function refuseRegistration(error: unknown): never {
  switch (codeOf(error)) {
    case 'desktop_unavailable':
      throw new PhoneAccessRefusal('desktop_elsewhere');
    case 'too_many_desktops':
      throw new PhoneAccessRefusal('too_many_desktops');
    case 'not_included':
      throw new PhoneAccessRefusal('relay_not_offered');
    default:
      throw new PhoneAccessRefusal('not_registered');
  }
}

export function createPhoneAccessService(
  options: PhoneAccessServiceOptions,
): PhoneAccessService {
  const { directory, handler, relay, sessions } = options;
  const warn = options.warn ?? (() => undefined);
  const path = join(directory, PHONE_ACCESS_FILENAME);
  let saved: Saved | undefined;
  let access: PhoneAccess | undefined;
  let problem: PhoneAccessProblem | null = null;
  let closed = false;
  let queue: Promise<unknown> = Promise.resolve();

  /** Every operation runs alone, so a start never races a stop or a save. */
  function inTurn<T>(step: () => Promise<T>): Promise<T> {
    const result = queue.then(step);
    queue = result.catch(() => undefined);
    return result;
  }

  async function load(): Promise<Saved> {
    if (saved) return saved;
    try {
      saved = parseSaved(await readFile(path, 'utf8'));
    } catch (error) {
      saved = { ...UNSET };
      // No file: never turned on. Anything else is shown, and left in place
      // until the owner chooses again.
      if (codeOf(error) !== 'ENOENT') problem = 'settings_damaged';
    }
    return saved;
  }

  /** Owner-only and whole: written beside the old file, then moved over it. */
  async function save(next: Saved): Promise<void> {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const file = await open(
        temporary,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
        0o600,
      );
      try {
        await file.writeFile(`${JSON.stringify({ v: 1, ...next })}\n`);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      warn(
        `Phone access settings were not saved (${codeOf(error) ?? 'error'})`,
      );
      throw new PhoneAccessRefusal('not_saved');
    }
    saved = next;
  }

  /** The library's object, which also reads the paired phones while off. */
  async function openAccess(port?: number): Promise<PhoneAccess> {
    if (access) return access;
    const current = await load();
    const { createPhoneAccess } = await import(
      '@happyvertical/smrt-desktop/lan'
    );
    access = await createPhoneAccess({
      directory,
      // Never used without one: `start` refuses first.
      handler: handler ?? ((_request, response) => response.end()),
      bearerFor: sessions?.bearerFor,
      port: port ?? current.port ?? options.port ?? DEFAULT_PHONE_PORT,
      host: options.host,
      interfaces: options.interfaces,
      relay,
      pages: options.pages,
      bundledRoutes: options.bundledRoutes,
      tailnetHost: current.tailnetHost,
      remoteEnabled: current.relayEnabled,
      relayGranted: current.relayGranted,
    });
    return access;
  }

  async function stop(): Promise<void> {
    const stopping = access;
    // Opened again on the next use, on the port saved by then.
    access = undefined;
    await stopping?.stop();
  }

  /** Listen as the owner chose. A failure becomes a problem, never an error. */
  async function start(): Promise<void> {
    if (!handler || closed) return;
    problem = null;
    try {
      let on = await openAccess();
      try {
        await on.start();
      } catch (error) {
        // Another program has the port. No phone knows it yet: take another.
        if (codeOf(error) !== 'EADDRINUSE' || on.listDevices().length > 0)
          throw error;
        await stop();
        on = await openAccess(0);
        await on.start();
      }
      const port = on.status()?.port ?? null;
      const current = await load();
      if (port !== current.port) await save({ ...current, port });
      registerSoon();
    } catch (error) {
      await stop().catch(() => undefined);
      problem = problemOf(error);
      warn(`Phone access did not start (${problem})`);
    }
  }

  async function refreshGrant(tenantId: string): Promise<void> {
    if (!relay || !options.granted) return;
    const granted = await options.granted(tenantId).catch(() => undefined);
    const current = await load();
    if (granted === undefined || granted === current.relayGranted) return;
    const next = { ...current, relayGranted: granted };
    // The person did not choose this, so a damaged file stays as it is and a
    // failed write costs only the memory of the answer.
    if (problem === 'settings_damaged') saved = next;
    else
      await save(next).catch(() => {
        saved = next;
      });
    await access?.configure({ relayGranted: granted });
  }

  /** The owner uses the relay, and the account includes it. */
  const relayWanted = (current: Saved) =>
    relay !== undefined && current.relayEnabled && current.relayGranted;

  async function register(on: PhoneAccess): Promise<void> {
    if (!options.register || !relayWanted(await load())) return;
    const key = await on.relayRegistrationKey();
    if (key) await options.register(key);
  }

  /**
   * For phones that are paired already, for example after the account changed.
   * Nothing waits for it: phones at home need no service, and until it is done
   * the relay is shown as not connected.
   */
  function registerSoon(): void {
    const on = access;
    if (!on?.status() || !options.register) return;
    void register(on).then(
      () => (access === on ? on.retryRelay() : undefined),
      () => warn('This computer is not registered for access away from home'),
    );
  }

  async function stateNow(): Promise<PhoneAccessState> {
    const current = await load();
    // Read from disk while off. A damaged list shows as the problem.
    const on = await openAccess().catch((error) => {
      problem ??= problemOf(error);
      return undefined;
    });
    // Repaired since it was last read; a problem of a start stays until Retry.
    if (on && problem === 'phones_damaged' && !current.enabled) problem = null;
    const status = on?.status() ?? null;
    const offered = relay !== undefined && current.relayGranted;
    return {
      available: handler !== undefined,
      enabled: current.enabled,
      running: status !== null,
      problem,
      port: status?.port ?? null,
      lan: [...(status?.lan ?? [])],
      tailnet: [...(status?.tailnet ?? [])],
      tailnetHost: current.tailnetHost,
      relay: offered
        ? {
            enabled: current.relayEnabled,
            // Creates the key if there is none, so only once it is wanted.
            desktopId: current.relayEnabled
              ? ((await on?.relayDesktopId().catch(() => null)) ?? null)
              : null,
            ...(status?.relay ?? { state: 'off' }),
          }
        : null,
      phones: (on?.listDevices() ?? []).map(
        ({ id, name, pairedAt, lastSeenAt }) => ({
          id,
          name,
          pairedAt,
          lastSeenAt,
        }),
      ),
    };
  }

  return {
    restore: () =>
      inTurn(async () => {
        if ((await load()).enabled) await start();
        else if (problem) warn(`Phone access is off (${problem})`);
      }),

    state: (tenantId) =>
      inTurn(async () => {
        await refreshGrant(tenantId);
        return stateNow();
      }),

    update: (tenantId, changes) =>
      inTurn(async () => {
        await refreshGrant(tenantId);
        const current = await load();
        const next = { ...current };
        if (changes.enabled !== undefined) next.enabled = changes.enabled;
        if (changes.enabled && !handler)
          throw new PhoneAccessRefusal('unavailable');
        if (changes.relayEnabled !== undefined) {
          if (changes.relayEnabled && !(relay && current.relayGranted))
            throw new PhoneAccessRefusal('relay_not_offered');
          next.relayEnabled = changes.relayEnabled;
        }
        if (changes.tailnetHost !== undefined) {
          const typed = changes.tailnetHost?.trim() || null;
          const { parseTailnetHost } = await import(
            '@happyvertical/smrt-desktop/lan'
          );
          const host = typed && parseTailnetHost(typed);
          if (host === undefined)
            throw new PhoneAccessRefusal('tailnet_host_invalid');
          next.tailnetHost = host;
        }
        await save(next);
        if (problem === 'settings_damaged') problem = null;
        await access?.configure({
          tailnetHost: next.tailnetHost,
          remoteEnabled: next.relayEnabled,
        });
        if (changes.relayEnabled) registerSoon();
        if (!next.enabled) {
          await stop();
          problem = null;
        } else if (!access?.status()) await start();
        return stateNow();
      }),

    retry: (tenantId) =>
      inTurn(async () => {
        await refreshGrant(tenantId);
        if (access?.status()) {
          await access.retryRelay();
          registerSoon();
        } else if ((await load()).enabled) await start();
        return stateNow();
      }),

    accountChanged: (tenantId) =>
      inTurn(async () => {
        await refreshGrant(tenantId);
        registerSoon();
      }).catch(() => undefined),

    createTicket: ({ id: userId, tenantId }) =>
      inTurn(async () => {
        const pairedBy = { userId, tenantId };
        // Another person with the owner role: their phone would never be served.
        if (!(await options.isOwner?.(pairedBy)))
          throw new LocalServiceRefusal(
            403,
            'only the owner of this computer can pair a phone',
          );
        if (!access?.status()) throw new PhoneAccessRefusal('phone_access_off');
        // Before the phone learns the relay's address, which is of no use to it
        // until the service knows this computer.
        await register(access).catch(refuseRegistration);
        try {
          return await access.createPairingTicket({
            lifetimeSeconds: TICKET_SECONDS,
            pairedBy,
          });
        } catch (error) {
          if (codeOf(error) === 'no_endpoint')
            throw new PhoneAccessRefusal('no_endpoint');
          throw error;
        }
      }),

    revoke: (_tenantId, phoneId) =>
      inTurn(async () => {
        const on = await openAccess().catch(() => undefined);
        const phone = on?.listDevices().find(({ id }) => id === phoneId);
        // Refused from now on even if it cannot be saved; the owner is told,
        // because the phone would be back after a restart.
        const revoked = await on?.revokeDevice(phoneId).catch(() => {
          throw new PhoneAccessRefusal('not_saved');
        });
        if (!revoked || !phone) throw new PhoneAccessRefusal('phone_not_found');
        // Already unusable: only the listener could present it, and the phone
        // is refused there. So a failure here does not undo the revocation.
        await sessions
          ?.end(phone)
          .catch(() => warn('The session of a revoked phone was not ended'));
        return stateNow();
      }),

    close: () => {
      closed = true;
      return inTurn(stop);
    },
  };
}

// ---------- this process's phone access

const warnLine = (line: string) => void process.stderr.write(`${line}\n`);

/** The relay the product or operator configured; none by default. */
export async function relayFromEnv(
  env: Record<string, string | undefined> = process.env,
  warn: (line: string) => void = warnLine,
): Promise<{ url: string; ca?: string } | undefined> {
  const url = env.SMRT_APP_SHELL_RELAY_URL?.trim();
  if (!url) return undefined;
  const caFile = env.SMRT_APP_SHELL_RELAY_CA_FILE?.trim();
  if (!caFile) return { url };
  try {
    return { url, ca: await readFile(caFile, 'utf8') };
  } catch {
    // The relay then shows as unreachable; the other ways in are unaffected.
    warn('SMRT_APP_SHELL_RELAY_CA_FILE could not be read');
    return { url };
  }
}

function portFromEnv(): number | undefined {
  const text = process.env.SMRT_APP_SHELL_PHONE_PORT?.trim();
  if (!text) return undefined;
  if (/^\d+$/.test(text) && isPort(Number(text))) return Number(text);
  warnLine('SMRT_APP_SHELL_PHONE_PORT is not a port; using the default');
  return undefined;
}

/**
 * The account's plan, through the grant source the product registered for this
 * process (app-runtime's signed device entitlement on a desktop). Not
 * `FeatureResolver`: its override tables exist only in the hosted database.
 * No source means the account includes nothing.
 */
export async function relayGrantedTo(tenantId: string): Promise<boolean> {
  return (await grantedFeatures(tenantId)).includes(REMOTE_ACCESS_FEATURE);
}

/** What one host supplies; everything else is the same for all of them. */
export interface PhoneAccessHost {
  /** Rejects (`code: 'not_found'`) where this app has no phone access. */
  admit(): Promise<void>;
  /** The live data root, known once the runtime is ready. */
  dataRoot(): Promise<string>;
  sessions(): PhoneSessions;
  /** Whether a person owns this installation now, read live. */
  isOwner: InstallationOwnerCheck;
  /** The app's pages a paired phone may open. None: no page. */
  pages?(): Promise<readonly string[]>;
  /** The app's approved bundled routes. None excludes bundled clients. */
  bundledRoutes?(): Promise<readonly string[]>;
  /** Where a hosted service's account is kept; see `localServiceAccount`. */
  place?(): BackupPlace | Promise<BackupPlace>;
}

export interface PhoneAccessBinding {
  /** Phone access of this process. */
  open(): Promise<PhoneAccessService>;
  /**
   * Called once by the build's entries with adapter-node's handler, before
   * they listen. Phones are served in this process, never through the loopback
   * server. Never rejects and nothing waits for it: phone access must not be
   * able to stop the app from opening.
   */
  serve(handler: LanRequestHandler): Promise<void>;
  /** Shutdown: stop serving phones. The owner's choice stays. */
  stop(): Promise<void>;
  /** Tests: a service in place of this process's. */
  set(next: PhoneAccessService | undefined): void;
  /** A route's answer; a refusal carries the code that the page words. */
  respond(
    run: (service: PhoneAccessService) => Promise<unknown>,
  ): Promise<Response>;
  /** Run one tool as the verified owner; see {@link PhoneAccessRefusal}. */
  runTool(
    name: string,
    args: Record<string, unknown>,
    owner: Pick<LocalServiceOwner, 'tenantId'>,
  ): Promise<PhoneAccessState>;
}

/** This process's phone access for one host. Binding it starts nothing. */
export function bindPhoneAccess(host: PhoneAccessHost): PhoneAccessBinding {
  let handler: LanRequestHandler | undefined;
  let service: Promise<PhoneAccessService> | undefined;
  let unsubscribe: (() => void) | undefined;

  /** Only where the product names a service; its client does the rest. */
  async function registration() {
    const account = host.place && localServiceAccount(await host.place());
    return (
      account && ((key: RelayRegistrationKey) => account.registerDesktop(key))
    );
  }

  async function open(): Promise<PhoneAccessService> {
    await host.admit();
    // A disconnected account's relay is left at once, not at the next look.
    unsubscribe ??= onServiceAccountChange((tenantId) => {
      void open().then(
        (phones) => phones.accountChanged(tenantId),
        () => undefined,
      );
    });
    service ??= (async () =>
      createPhoneAccessService({
        directory: join(await host.dataRoot(), 'lan'),
        handler,
        sessions: host.sessions(),
        isOwner: host.isOwner,
        relay: await relayFromEnv(),
        granted: relayGrantedTo,
        pages: await host.pages?.(),
        bundledRoutes: await host.bundledRoutes?.(),
        register: await registration(),
        port: portFromEnv(),
        warn: warnLine,
      }))();
    service.catch(() => {
      service = undefined;
    });
    return service;
  }

  return {
    open,

    async serve(next) {
      handler = next;
      try {
        await (await open()).restore();
      } catch (error) {
        if (!isNotOffered(error)) warnLine('Phone access is unavailable');
      }
    },

    async stop() {
      unsubscribe?.();
      unsubscribe = undefined;
      await (await service?.catch(() => undefined))?.close();
    },

    set(next) {
      service = next && Promise.resolve(next);
    },

    async respond(run) {
      try {
        return serviceJson(await run(await open()));
      } catch (error) {
        if (!(error instanceof PhoneAccessRefusal)) throw error;
        return serviceJson(
          { error: error.message, code: error.code },
          error.status,
        );
      }
    },

    async runTool(name, args, { tenantId }) {
      const phones = await open();
      if (name === SET_PHONE_ACCESS_TOOL)
        return phones.update(tenantId, parsePhoneAccessChanges(args));
      if (name === REVOKE_PHONE_TOOL) {
        if (typeof args.id !== 'string' || Object.keys(args).length !== 1)
          throw new LocalServiceRefusal(400, 'send { id }');
        return phones.revoke(tenantId, args.id);
      }
      if (Object.keys(args).length > 0)
        throw new LocalServiceRefusal(400, 'this tool takes no arguments');
      return name === RETRY_PHONE_ACCESS_TOOL
        ? phones.retry(tenantId)
        : phones.state(tenantId);
    },
  };
}

// ---------- MCP tools

export const GET_PHONE_ACCESS_TOOL = 'app_getphoneaccess';
export const SET_PHONE_ACCESS_TOOL = 'app_setphoneaccess';
export const RETRY_PHONE_ACCESS_TOOL = 'app_retryphoneaccess';
export const REVOKE_PHONE_TOOL = 'app_revokephone';

const nothing = {
  type: 'object',
  properties: {},
  additionalProperties: false,
} as const;

/**
 * Parity with `/api/shell/phone-access*` but for one operation: creating a
 * pairing ticket. It is a credential that lets whoever holds it pair a phone,
 * and a tool result is kept in transcripts and sent to a model provider. The
 * owner gets it on the settings page, where the phone scans it.
 */
export const phoneAccessMcpTools = [
  {
    name: GET_PHONE_ACCESS_TOOL,
    description:
      'Read phone access: whether it is on, the addresses a phone can use, the relay state and the paired phones. Pairing a new phone happens in Settings, by scanning a code.',
    inputSchema: nothing,
    annotations: { readOnlyHint: true, openWorldHint: false },
    side: 'shell',
    risky: false,
  },
  {
    name: SET_PHONE_ACCESS_TOOL,
    description:
      'Turn phone access on or off, set this computer’s tailnet name or address (null clears it), or turn the relay on or off when it is offered.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        tailnetHost: { type: ['string', 'null'] },
        relayEnabled: { type: 'boolean' },
      },
      additionalProperties: false,
      minProperties: 1,
    },
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
  {
    name: RETRY_PHONE_ACCESS_TOOL,
    description:
      'Start phone access again after a problem, or try the relay again now.',
    inputSchema: nothing,
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
  {
    name: REVOKE_PHONE_TOOL,
    description:
      'Unpair a phone at once, by the id app_getphoneaccess gives. It must be paired again to connect.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: {
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
] as const;

export function isPhoneAccessTool(name: string): boolean {
  return phoneAccessMcpTools.some((tool) => tool.name === name);
}

/** Bearer clients need an explicit settings grant as well as live ownership. */
export const allowsPhoneAccessMcp = (principal: LocalServiceCaller): boolean =>
  mayUseServiceTools(principal, PHONE_ACCESS_PERMISSION);
