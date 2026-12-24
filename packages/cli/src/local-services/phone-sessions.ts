// The session a paired phone acts with (#6447). A phone shows its own
// credential to the phone listener only; the listener then asks here for a
// smrt-users session of this computer's owner and passes it to the app as
// `Authorization: Bearer`. The session id never leaves this process: it is
// not sent to the phone, logged or returned, and it opens nothing else.
//
// - It never expires. It ends when the phone is revoked.
// - `refusePhoneSessionCookie` refuses it as a cookie, on every route.
// - `phoneRoute` answers only a request the listener passed on.
import type { PairedDevice } from '@happyvertical/smrt-desktop/lan';
import {
  DEFAULT_ROLE_SLUGS,
  MembershipCollection,
  MembershipStatus,
  RoleCollection,
  SESSION_NEVER_EXPIRES,
  SessionService,
} from '@happyvertical/smrt-users';
import {
  createMobileAuthHandlers,
  type MobileAuthHandlers,
} from '@happyvertical/smrt-users/sveltekit';
import type { DatabaseInterface } from '@happyvertical/sql';
import { type LocalServiceOwner, serviceJson } from './refusal.js';

export interface PhoneSessions {
  /** The phone's session, or null while this computer has no owner yet. */
  bearerFor(phone: Pick<PairedDevice, 'id'>): Promise<string | null>;
  /** End the session of a revoked phone, for good. */
  end(phoneId: string): Promise<void>;
}

/** The one owner of this computer; null for none, or for more than one. */
export async function localOwner(
  db: DatabaseInterface,
): Promise<LocalServiceOwner | null> {
  const roles = await RoleCollection.create({ db });
  const role = await roles.findSystemRoleBySlug(DEFAULT_ROLE_SLUGS.OWNER);
  if (!role?.id) return null;
  const memberships = await MembershipCollection.create({ db });
  const owners = await memberships.list({
    where: { roleId: role.id, status: MembershipStatus.ACTIVE },
    limit: 2,
  });
  const [owner] = owners;
  return owners.length === 1 && owner.userId && owner.tenantId
    ? { id: owner.userId, tenantId: owner.tenantId }
    : null;
}

/** Sessions of the paired phones, in the app's own database. */
export function createPhoneSessions(
  database: () => Promise<DatabaseInterface>,
): PhoneSessions {
  const current = new Map<string, string>();
  const ended = new Set<string>();
  /** One step at a time per phone, so an end never races a new session. */
  const queues = new Map<string, Promise<unknown>>();
  let opening: Promise<SessionService> | undefined;
  let swept: Promise<unknown> | undefined;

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
   * The ids are kept in memory only, so what an earlier process (or a restored
   * backup) left can never be used again: end it before the first use.
   */
  async function sweep(owner: LocalServiceOwner): Promise<void> {
    swept ??= service().then((sessions) =>
      sessions.destroyUserSessionsByAuthMethod(owner.id, 'mobile'),
    );
    swept.catch(() => {
      swept = undefined;
    });
    await swept;
  }

  return {
    bearerFor: ({ id }) =>
      inTurn(id, async () => {
        if (ended.has(id)) return null;
        const owner = await localOwner(await database());
        if (!owner) return null;
        await sweep(owner);
        const sessions = await service();
        const kept = current.get(id);
        if (kept) {
          const session = await sessions.loadSessionContext(kept);
          if (
            session?.user.id === owner.id &&
            session.tenantId === owner.tenantId
          )
            return kept;
          // Ended some other way. The phone is still paired, and a 401 would
          // make it forget that, so it gets another session.
          await sessions.destroySession(kept);
        }
        const made = await sessions.createSession(owner.id, owner.tenantId, {
          ttl: SESSION_NEVER_EXPIRES,
          authMethod: 'mobile',
          data: { source: 'paired-phone', phoneId: id },
        });
        current.set(id, made);
        return made;
      }),

    end: (phoneId) => {
      ended.add(phoneId);
      return inTurn(phoneId, async () => {
        const kept = current.get(phoneId);
        current.delete(phoneId);
        if (kept) await (await service()).destroySession(kept);
        const owner = await localOwner(await database());
        if (owner) await sweep(owner);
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
    return pick(mounted.handlers)({ request: event.request });
  };
}
