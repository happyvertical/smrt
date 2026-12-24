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
import type { Handle } from '@sveltejs/kit/hooks';
import { getShellDb, isLocalInstallationOwner } from './host.ts';
import { json } from './http.ts';

type Phone = Pick<PairedDevice, 'id' | 'pairedBy'>;

export interface PhoneSessions {
  /** The token of the phone's session; null unless its person is the owner. */
  bearerFor(phone: Phone): Promise<string | null>;
  /** End the session of a revoked phone, for good. */
  end(phone: Phone): Promise<void>;
}

/** Sessions of the paired phones of the shell database. */
export function createPhoneSessions(
  database: () => Promise<DatabaseInterface> = getShellDb,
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
        if (!pairedBy || !(await isLocalInstallationOwner(pairedBy))) {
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
 * A phone's session is never a cookie: the phone listener removes the cookies
 * of a phone, so one that arrives as a cookie was taken from this computer.
 * Runs right after the runtime's session step, before any route.
 */
export const refusePhoneSessionCookie: Handle = ({ event, resolve }) =>
  event.locals.authMethod === 'mobile'
    ? json({ error: 'sign in first' }, 401)
    : resolve(event);

let mounted: { db: DatabaseInterface; handlers: MobileAuthHandlers } | null =
  null;

/** The mobile contract's handlers over the shell database. */
async function mobileHandlers(): Promise<MobileAuthHandlers> {
  const db = await getShellDb();
  if (mounted?.db !== db)
    mounted = { db, handlers: createMobileAuthHandlers({ db }) };
  return mounted.handlers;
}

interface PhoneRouteEvent {
  request: Request;
  platform?: unknown;
}

/**
 * One route of the mobile contract, for a paired phone only. Any other request
 * (this computer's browser, the hosted app) gets a 404 whatever it carries;
 * no header can make a request look like a phone's.
 */
export async function phoneRoute(
  event: PhoneRouteEvent,
  pick: (handlers: MobileAuthHandlers) => MobileAuthHandlers['authStart'],
): Promise<Response> {
  const { req } = (event.platform ?? {}) as { req?: unknown };
  const { pairedDeviceOf } = await import('@happyvertical/smrt-desktop/lan');
  if (!pairedDeviceOf(req)) return json({ error: 'not found' }, 404);
  return pick(await mobileHandlers())({ request: event.request });
}
