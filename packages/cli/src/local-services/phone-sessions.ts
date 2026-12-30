// The session a paired phone acts with (#6447). A phone shows its own
// credential to the phone listener only; the listener then asks here for a
// smrt-users session of the person who showed its pairing code, and passes the
// session's token to the app as `Authorization: Bearer`. The token never leaves
// this process: it is not sent to the phone, stored, logged or returned, and it
// opens nothing else.
//
// - That person must own this installation, asked again for each request. A
//   phone never passes to the next owner: they pair their own.
// - It never expires. It ends when the phone is revoked, and with its first
//   request after that person stopped being the owner.
// - `refusePhoneSessionCookie` refuses it as a cookie, on every route.
// - `phoneRoute` answers only a request the listener passed on.
import type { PairedBy, PairedDevice } from '@happyvertical/smrt-desktop/lan';
import {
  type IssuedSession,
  SESSION_NEVER_EXPIRES,
  SessionService,
} from '@happyvertical/smrt-users';
import {
  createMobileAuthHandlers,
  type MobileAuthHandlers,
} from '@happyvertical/smrt-users/sveltekit';
import type { DatabaseInterface } from '@happyvertical/sql';
import { serviceJson } from './refusal.js';

type Phone = Pick<PairedDevice, 'id' | 'pairedBy'>;

/** Whether this person owns this installation now; the host reads it live. */
export type InstallationOwnerCheck = (person: PairedBy) => Promise<boolean>;

export interface PhoneSessions {
  /** The token of the phone's session; null unless its person is the owner. */
  bearerFor(phone: Phone): Promise<string | null>;
  /** End the session of a revoked phone, for good. */
  end(phone: Phone): Promise<void>;
}

/** Sessions of the paired phones, in the app's own database. */
export function createPhoneSessions(
  database: () => Promise<DatabaseInterface>,
  isOwner: InstallationOwnerCheck,
): PhoneSessions {
  const current = new Map<string, IssuedSession>();
  const ended = new Set<string>();
  /** One step at a time per phone, so an end never races a new session. */
  const queues = new Map<string, Promise<unknown>>();
  let opening: Promise<SessionService> | undefined;
  const swept = new Map<string, Promise<unknown>>();

  function inTurn<T>(phoneId: string, step: () => Promise<T>): Promise<T> {
    const result = (queues.get(phoneId) ?? Promise.resolve()).then(step);
    const settled = result.catch(() => undefined);
    queues.set(phoneId, settled);
    void settled.then(() => {
      if (queues.get(phoneId) === settled) queues.delete(phoneId);
    });
    return result;
  }

  async function service(): Promise<SessionService> {
    opening ??= database().then((db) => SessionService.create({ db }));
    opening.catch(() => {
      opening = undefined;
    });
    return opening;
  }

  /**
   * The tokens are kept in memory only, so what an earlier process (or a
   * restored backup) left can never be used again: end it before the first use.
   */
  async function sweep({ userId }: PairedBy): Promise<void> {
    let sweeping = swept.get(userId);
    if (!sweeping) {
      sweeping = service().then((sessions) =>
        sessions.destroyUserSessionsByAuthMethod(userId, 'mobile'),
      );
      swept.set(userId, sweeping);
      sweeping.catch(() => swept.delete(userId));
    }
    await sweeping;
  }

  async function endCurrent(phoneId: string): Promise<void> {
    const kept = current.get(phoneId);
    if (!kept) return;
    await (await service()).destroySession(kept.sessionId);
    current.delete(phoneId);
  }

  return {
    bearerFor: ({ id, pairedBy }) =>
      inTurn(id, async () => {
        if (ended.has(id)) return null;
        if (!pairedBy || !(await isOwner(pairedBy))) {
          await endCurrent(id);
          if (pairedBy) await sweep(pairedBy);
          return null;
        }
        await sweep(pairedBy);
        const sessions = await service();
        const kept = current.get(id);
        if (kept) {
          if (await sessions.loadSessionContextByToken(kept.token))
            return kept.token;
          // Ended some other way. The phone is still paired, and a 401 would
          // make it forget that, so it gets another session.
          await endCurrent(id);
        }
        const made = await sessions.createSession(
          pairedBy.userId,
          pairedBy.tenantId,
          {
            ttl: SESSION_NEVER_EXPIRES,
            authMethod: 'mobile',
            data: { source: 'paired-phone', phoneId: id },
          },
        );
        current.set(id, made);
        return made.token;
      }),

    end: ({ id, pairedBy }) => {
      ended.add(id);
      return inTurn(id, async () => {
        await endCurrent(id);
        if (pairedBy) await sweep(pairedBy);
      });
    },
  };
}

/**
 * Lets a host's session step sign a paired phone in on the pages it may open.
 * The listener verified the phone and passes its session as a bearer; the
 * session step reads a cookie, so until the returned undo is called the event
 * shows that session as one. No other request is touched. Call the undo before
 * any route runs: no route may see a phone as a browser with a cookie, and the
 * bearer stays on the request, where checks for the owner's own browser refuse
 * it.
 */
export async function presentPhoneSession(
  event: {
    platform?: unknown;
    cookies: { get(name: string, options?: unknown): string | undefined };
  },
  cookieName: string,
): Promise<() => void> {
  if (!(await isPhoneRequest(event))) return () => undefined;
  const { req } = event.platform as {
    req: { headers: { authorization?: string } };
  };
  const session = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  const { cookies } = event;
  event.cookies = Object.assign(Object.create(cookies), {
    get: (name: string) => (name === cookieName ? session : undefined),
  });
  return () => {
    event.cookies = cookies;
  };
}

/**
 * Whether a request carries a phone's session without coming through the phone
 * listener. The listener removes the cookies of a phone and passes its session
 * on as a bearer, so one that arrives as a cookie was taken from this
 * computer. A host asks right after its session step, before any route.
 */
export const isPhoneSessionCookie = async (event: {
  locals: object;
  platform?: unknown;
}): Promise<boolean> =>
  (event.locals as { authMethod?: unknown }).authMethod === 'mobile' &&
  !(await isPhoneRequest(event));

/** The answer to it. */
export const refusePhoneSession = (): Response =>
  serviceJson({ error: 'sign in first' }, 401);

export interface PhoneRouteEvent {
  request: Request;
  platform?: unknown;
}

/** Whether the phone listener passed this request on; no header can say so. */
export async function isPhoneRequest(
  event: Pick<PhoneRouteEvent, 'platform'>,
): Promise<boolean> {
  const { req } = (event.platform ?? {}) as { req?: unknown };
  const { pairedDeviceOf } = await import('@happyvertical/smrt-desktop/lan');
  return Boolean(pairedDeviceOf(req));
}

/** One route of the mobile contract, for a paired phone only. */
export type PhoneRoute = (
  event: PhoneRouteEvent,
  pick: (handlers: MobileAuthHandlers) => MobileAuthHandlers['authStart'],
) => Promise<Response>;

/**
 * The mobile contract's routes over the app's database. Any request but a
 * paired phone's (this computer's browser, a hosted app) gets a 404 whatever
 * it carries; no header can make a request look like a phone's.
 */
export function createPhoneRoute(
  database: () => Promise<DatabaseInterface>,
): PhoneRoute {
  let mounted: { db: DatabaseInterface; handlers: MobileAuthHandlers } | null =
    null;
  return async (event, pick) => {
    if (!(await isPhoneRequest(event)))
      return serviceJson({ error: 'not found' }, 404);
    const db = await database();
    if (mounted?.db !== db)
      mounted = { db, handlers: createMobileAuthHandlers({ db }) };
    // The LAN gate sets a synthetic Origin solely to satisfy SvelteKit's
    // cookie-CSRF check after stripping cookies and authenticating the paired
    // phone. Once isPhoneRequest(event) passes, drop that header so
    // createMobileAuthHandlers does not reject it as a cross-origin browser
    // write (for example when Host differs from the internal request URL).
    let request = event.request;
    if (request.headers.has('origin')) {
      const headers = new Headers(request.headers);
      headers.delete('origin');
      request = new Request(request, { headers });
    }
    return pick(mounted.handlers)({ request });
  };
}
