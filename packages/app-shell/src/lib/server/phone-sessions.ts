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
import type { Handle } from '@sveltejs/kit/hooks';
import { getShellDb } from './host.ts';
import { json } from './http.ts';
import type { Principal } from './owner.ts';

export interface PhoneSessions {
  /** The phone's session, or null while this computer has no owner yet. */
  bearerFor(phone: Pick<PairedDevice, 'id'>): Promise<string | null>;
  /** End the session of a revoked phone, for good. */
  end(phoneId: string): Promise<void>;
}

/** The one owner of this computer; null for none, or for more than one. */
async function localOwner(db: DatabaseInterface): Promise<Principal | null> {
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

/** Sessions of the paired phones of the shell database. */
export function createPhoneSessions(
  database: () => Promise<DatabaseInterface> = getShellDb,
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
  async function sweep(owner: Principal): Promise<void> {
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
