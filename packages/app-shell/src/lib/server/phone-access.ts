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
import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import type {
  LanRequestHandler,
  PairingTicket,
  PhoneAccess,
  PhoneAccessRelayStatus,
} from '@happyvertical/smrt-desktop/lan';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';
import { EngineError } from '../../engine/index.ts';
import {
  dataRoot,
  isLocalInstallationOwner,
  requireLocalProfile,
} from './host.ts';
import { HttpError, json } from './http.ts';
import { PolicyError, type Principal } from './owner.ts';
import { createPhoneSessions, type PhoneSessions } from './phone-sessions.ts';

/** The first port tried. It is then saved: a paired phone returns to it. */
export const DEFAULT_PHONE_PORT = 47110;
export const PHONE_ACCESS_FILENAME = 'phone-access.json';
export const PHONE_ACCESS_PERMISSION = 'phone-access.customize';
/** The library's 5 minutes, stated here because the page renews before it. */
const TICKET_SECONDS = 300;

registerPermissionDefinitions([
  {
    slug: PHONE_ACCESS_PERMISSION,
    category: 'phone-access',
    name: 'Change phone access',
    description:
      'Turn phone access on or off, choose how phones connect and revoke phones',
  },
]);

/** Why phone access is not running although the owner turned it on. */
export type PhoneAccessProblem =
  /** The saved choice cannot be read. Phone access is off until chosen again. */
  | 'settings_damaged'
  /** The list of paired phones cannot be read; it is left in place. */
  | 'phones_damaged'
  /** This computer's phone access key cannot be read; it is left in place. */
  | 'identity_damaged'
  | 'port_in_use'
  | 'start_failed';

export interface PhoneAccessState {
  /** False when this server cannot serve phones (`vite dev`). */
  available: boolean;
  /** The owner's choice. */
  enabled: boolean;
  running: boolean;
  problem: PhoneAccessProblem | null;
  port: number | null;
  /** Addresses on the home network now. */
  lan: string[];
  /** Addresses on a tailnet now. */
  tailnet: string[];
  tailnetHost: string | null;
  /** Null unless the product has a relay and the account includes it. */
  relay:
    | null
    | ({ enabled: boolean; desktopId: string | null } & PhoneAccessRelayStatus);
  phones: {
    id: string;
    name: string;
    pairedAt: string;
    lastSeenAt: string | null;
  }[];
}

export type PhoneAccessRefusalCode =
  | 'invalid'
  | 'unavailable'
  | 'phone_access_off'
  | 'no_endpoint'
  | 'tailnet_host_invalid'
  | 'relay_not_offered'
  | 'phone_not_found'
  | 'not_saved';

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
  phone_not_found: [404, 'This phone is not paired.'],
  not_saved: [500, 'The phone access settings could not be saved.'],
};

/** A refusal with a code the page translates; the text is for API clients. */
export class PhoneAccessRefusal extends HttpError {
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
  /** The shell's own directory for it: `lan` under the data root. */
  directory: string;
  /** This process's request handler; undefined under `vite dev`. */
  handler?: LanRequestHandler;
  /** The owner's session each paired phone acts with. */
  sessions?: PhoneSessions;
  /** The product's relay, if it has one. */
  relay?: { url: string; ca?: string };
  /**
   * Whether the account includes the relay. Undefined while that cannot be
   * found out: the last answer then stands, and the relay checks for itself.
   */
  granted?: (tenantId: string) => Promise<boolean | undefined>;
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
  /**
   * A new single-use pairing ticket, for a phone that acts as `owner`: the
   * installation's owner, else a 403. A secret: see the module comment.
   */
  createTicket(owner: Principal): Promise<PairingTicket>;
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
        if (!next.enabled) {
          await stop();
          problem = null;
        } else if (!access?.status()) await start();
        return stateNow();
      }),

    retry: (tenantId) =>
      inTurn(async () => {
        await refreshGrant(tenantId);
        if (access?.status()) await access.retryRelay();
        else if ((await load()).enabled) await start();
        return stateNow();
      }),

    createTicket: ({ id: userId, tenantId }) =>
      inTurn(async () => {
        const pairedBy = { userId, tenantId };
        // Another person with the owner role: their phone would never be served.
        if (!(await isLocalInstallationOwner(pairedBy)))
          throw new PolicyError(
            403,
            'only the owner of this computer can pair a phone',
            'owner_only',
          );
        if (!access?.status()) throw new PhoneAccessRefusal('phone_access_off');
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
  const { FEATURE_REMOTE_ACCESS, getFeatureGrantSource } = await import(
    '@happyvertical/smrt-features'
  );
  const grants = await getFeatureGrantSource()?.getGrants(tenantId);
  return grants?.featureKeys.includes(FEATURE_REMOTE_ACCESS) ?? false;
}

let handler: LanRequestHandler | undefined;
let service: Promise<PhoneAccessService> | undefined;

/** Phone access of this process. A 404 in the hosted app. */
export async function phoneAccess(): Promise<PhoneAccessService> {
  await requireLocalProfile('phone access');
  service ??= (async () =>
    createPhoneAccessService({
      directory: join(await dataRoot(), 'lan'),
      handler,
      sessions: createPhoneSessions(),
      relay: await relayFromEnv(),
      granted: relayGrantedTo,
      port: portFromEnv(),
      warn: warnLine,
    }))();
  service.catch(() => {
    service = undefined;
  });
  return service;
}

/**
 * Called once by the build's entries with adapter-node's handler, before they
 * listen (`embed-slot.ts`). Phones are served in this process, never through
 * the loopback server. Never rejects and nothing waits for it: phone access
 * must not be able to stop the app from opening.
 */
export async function servePhones(next: LanRequestHandler): Promise<void> {
  handler = next;
  try {
    await (await phoneAccess()).restore();
  } catch (error) {
    // The hosted app has no phone access: nothing to say there.
    if (error instanceof EngineError && error.code === 'not_found') return;
    warnLine('Phone access is unavailable');
  }
}

/** Shutdown: stop serving phones. The owner's choice stays for the next start. */
export async function stopPhoneAccess(): Promise<void> {
  const open = service;
  await (await open?.catch(() => undefined))?.close();
}

/** Tests: a service in place of this process's. */
export function setPhoneAccess(next: PhoneAccessService | undefined): void {
  service = next && Promise.resolve(next);
}

/** `guarded` keeps only the message; the page needs the code as well. */
export async function phoneAccessResponse(
  run: (service: PhoneAccessService) => Promise<unknown>,
): Promise<Response> {
  try {
    return json(await run(await phoneAccess()));
  } catch (error) {
    if (!(error instanceof PhoneAccessRefusal)) throw error;
    return json({ error: error.message, code: error.code }, error.status);
  }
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
export function allowsPhoneAccessMcp(principal: McpAppPrincipal): boolean {
  return (
    principal.kind === 'human' &&
    (!principal.identity ||
      principal.scopes?.includes(PHONE_ACCESS_PERMISSION) === true)
  );
}

/** Run one tool as the verified owner; refusals are {@link PhoneAccessRefusal}. */
export async function runPhoneAccessTool(
  name: string,
  args: Record<string, unknown>,
  owner: Principal,
): Promise<PhoneAccessState> {
  const phones = await phoneAccess();
  if (name === SET_PHONE_ACCESS_TOOL)
    return phones.update(owner.tenantId, parsePhoneAccessChanges(args));
  if (name === REVOKE_PHONE_TOOL) {
    if (typeof args.id !== 'string' || Object.keys(args).length !== 1)
      throw new HttpError(400, 'send { id }');
    return phones.revoke(owner.tenantId, args.id);
  }
  if (Object.keys(args).length > 0)
    throw new HttpError(400, 'this tool takes no arguments');
  return name === RETRY_PHONE_ACCESS_TOOL
    ? phones.retry(owner.tenantId)
    : phones.state(owner.tenantId);
}
