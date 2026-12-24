/**
 * Who owns a local installation: a person who holds the named permission
 * `installation.owner` in the main tenant, asked live of
 * `isInstallationOwner()`. There can be several. Nothing here counts people
 * to decide what somebody may do.
 *
 * @internal
 */
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import {
  isInstallationOwner,
  MembershipCollection,
  TenantCollection,
} from '@happyvertical/smrt-users';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { LocalInstallationIdentity } from './local-installation-identity.js';
import { LocalRuntimeError } from './local-runtime-error.js';

/** What this installation recorded about itself, and its configuration. */
export interface LocalOwnerSource {
  readonly identity: LocalInstallationIdentity;
  /** `ownerTenant.slug`, for installations claimed before ids were recorded. */
  readonly ownerTenantSlug: string;
}

/** An installation owner, in the main tenant. */
export interface LocalInstallationOwner {
  readonly userId: string;
  readonly tenantId: string;
}

/**
 * The main tenant: the one the recorded owner membership belongs to (active or
 * not), else the reserved tenant setup created, else the one with the
 * configured slug (installations claimed at v0.60.9 or earlier recorded no
 * ids). `null` when none of them exists; the only tenant, or the oldest, is
 * never assumed.
 */
export async function findMainTenantId(
  db: DatabaseInterface,
  { identity, ownerTenantSlug }: LocalOwnerSource,
): Promise<string | null> {
  return withSystemContext(async () => {
    const memberships = await MembershipCollection.create({ db });
    const recorded = await memberships.get({ id: identity.membershipId });
    if (recorded?.tenantId) return recorded.tenantId;
    const tenants = await TenantCollection.create({ db });
    const tenant =
      (await tenants.get({ id: identity.tenantId })) ??
      (await tenants.findBySlug(ownerTenantSlug));
    return tenant?.id ?? null;
  });
}

/**
 * Asks about one person. The current request can only narrow the answer, unless
 * the caller asks who the person is, whatever the request may do.
 */
export async function ownsInstallation(
  db: DatabaseInterface,
  mainTenantId: string | null,
  userId: string,
  ignoreRequestLimits = false,
): Promise<boolean> {
  return isInstallationOwner(userId, {
    db,
    mainTenant: mainTenantId,
    ignoreRequestLimits,
  });
}

/** Whom to pick, for {@link pickOwnerToActFor}. */
export interface OwnerChoice {
  /** The person signed in already, if any. */
  readonly currentUserId?: string | null;
  /** Exactly this person or nobody: an operator named them. */
  readonly userId?: string;
  /** The message is for the operator's own terminal: it may name ids. */
  readonly operator?: boolean;
}

function unavailable(message: string): LocalRuntimeError {
  return new LocalRuntimeError('owner_unavailable', message);
}

/**
 * Pick the person that local sign-in, recovery or an operator's token acts
 * for: the one signed in, else the one who set the installation up, else the
 * only holder of the permission in the main tenant.
 *
 * This only chooses among people who already are installation owners. It grants
 * nothing: everybody it can return passes {@link ownsInstallation} now, and
 * every later check asks that again. Fails closed with `owner_unavailable`.
 */
export async function pickOwnerToActFor(
  db: DatabaseInterface,
  source: LocalOwnerSource,
  choice: OwnerChoice = {},
): Promise<LocalInstallationOwner> {
  const tenantId = await findMainTenantId(db, source);
  if (!tenantId) {
    throw unavailable(
      'There is no active owner: this installation has not been set up, or its main tenant cannot be found. If the application gives its owner tenant another slug, set ownerTenant.slug (for smrt app: --owner-tenant <slug>).',
    );
  }
  const owns = (userId: string) => ownsInstallation(db, tenantId, userId);
  if (choice.userId !== undefined) {
    if (await owns(choice.userId)) return { userId: choice.userId, tenantId };
    throw unavailable(
      `That person is not an owner of this installation. ${howToGrant(tenantId, choice)}`,
    );
  }
  for (const userId of [choice.currentUserId, source.identity.ownerId]) {
    if (userId && (await owns(userId))) return { userId, tenantId };
  }
  const memberships = await withSystemContext(async () =>
    (await MembershipCollection.create({ db })).findByTenant(tenantId),
  );
  const holders: string[] = [];
  for (const { userId } of memberships) {
    if (userId && !holders.includes(userId) && (await owns(userId)))
      holders.push(userId);
  }
  const [only, another] = holders;
  if (!only) {
    throw unavailable(
      `There is no active owner: nobody active holds installation.owner in the main tenant. ${howToGrant(tenantId, choice)}`,
    );
  }
  if (another) {
    throw unavailable(
      `Several people own this installation, and the person who set it up is not one of them. Name the one to sign in: smrt app recover --user-id <id>${
        choice.operator ? ` (${holders.join(', ')})` : ''
      }. A key for one of them is made in the application, by that person signed in.`,
    );
  }
  return { userId: only, tenantId };
}

function howToGrant(tenantId: string, { operator }: OwnerChoice): string {
  return `Make the owner's user and membership active again, or grant the permission to a member with smrt users:grant-installation-owner --user-id <id> --main-tenant-id ${
    operator ? tenantId : '<id>'
  }, with NODE_ENV=development and DATABASE_URL set to the application's database.`;
}
