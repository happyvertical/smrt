import {
  isDatabaseTransactionActive,
  isEmbeddedDatabase,
  usesPostgresDialect,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import {
  type DatabaseInterface,
  isTransactionHandle,
} from '@happyvertical/sql';
import { WorkItemCollection } from '../collections/WorkItems.js';
import type { WorkItem } from '../models/WorkItem.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import {
  applyWorkItemRequest,
  boundedString,
  WorkItemRequestConflict,
} from '../work-items/requests.js';
import {
  assertWorkItemWorkflowCurrent,
  type LockedWorkItemWorkflow,
  lockWorkItemWorkflow,
  readWorkItemWorkflow,
  workflowTransactionActive,
} from '../workflows/locking.js';
import {
  belongsToTenantGroup,
  type ClaimPrincipal,
  isAssignablePerson,
  isTenantGroup,
  readClaimPrincipal,
} from './authority.js';
import { WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS } from './limits.js';
import {
  saveClaimRecord,
  type WorkItemAssignment,
  WorkItemAssignmentCollection,
  type WorkItemClaim,
  WorkItemClaimCollection,
} from './models.js';

export interface WorkItemClaimActor {
  tenantId: string;
  userId: string;
}

export type WorkItemAssignmentTarget =
  | { kind: 'person'; profileId: string }
  | { kind: 'group'; groupId: string }
  | null;

export type WorkItemClaimOperation =
  | 'assign'
  | 'acquire'
  | 'current'
  | 'heartbeat'
  | 'release'
  | 'expire'
  | 'revoke';

export interface WorkItemClaimsOptions {
  db: DatabaseInterface;
  /** Host permission check. Credential validation and custody stay in the host. */
  authorize(input: {
    actor: WorkItemClaimActor;
    operation: WorkItemClaimOperation;
    workItem: WorkItem;
    db: DatabaseInterface;
    /**
     * The lease an `acquire` or `heartbeat` requests, already checked to be
     * 1 to 86400000 milliseconds, so a host can refuse a lease longer than
     * the credential allows. Absent when no lease was requested, for every
     * other operation and for the advisory `isClaimable` check.
     */
    leaseMs?: number;
  }): boolean | Promise<boolean>;
}

/** Optional, bounded attribution carried on claim transitions. */
export interface WorkItemClaimAttribution {
  /** The agent runtime or tool, such as `Claude Code`. */
  runtime?: string;
  session?: string;
  branch?: string;
  worktree?: string;
  /** Why the transition happened. */
  reason?: string;
  /** Structured handoff, conventionally JSON text. */
  handoff?: string;
}

export { WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS };

const ATTRIBUTION_KEYS = Object.keys(
  WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS,
) as (keyof WorkItemClaimAttribution)[];
// Free text may span lines; identifiers may not contain control characters.
const MULTILINE_ATTRIBUTION = new Set(['reason', 'handoff']);

function readAttribution(input: unknown): WorkItemClaimAttribution {
  const attribution: WorkItemClaimAttribution = {};
  if (input === undefined || input === null) return attribution;
  if (typeof input !== 'object' || Array.isArray(input))
    throw new WorkItemClaimError(
      'invalid_input',
      'Claim attribution must be an object.',
    );
  for (const key of ATTRIBUTION_KEYS) {
    const value = (input as Record<string, unknown>)[key];
    // Null reads as not supplied.
    if (value === undefined || value === null) continue;
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS[key] ||
      (MULTILINE_ATTRIBUTION.has(key)
        ? /[\p{Cc}\p{Cs}]/u.test(value.replace(/[\n\r\t]/g, ''))
        : /[\p{Cc}\p{Cs}]/u.test(value))
    )
      throw new WorkItemClaimError(
        'invalid_input',
        `Claim ${key} must be a non-empty string of at most ${String(WORK_ITEM_CLAIM_ATTRIBUTION_LIMITS[key])} characters.`,
      );
    attribution[key] = value;
  }
  return attribution;
}

/** The attribution a claim row carries, with unset fields omitted. */
export function claimAttribution(
  claim: Partial<Record<keyof WorkItemClaimAttribution, string | null>>,
): WorkItemClaimAttribution {
  const attribution: WorkItemClaimAttribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = claim[key];
    if (typeof value === 'string') attribution[key] = value;
  }
  return attribution;
}

export interface WorkItemClaimFence {
  workItemId: string;
  generation: number;
  version: number;
}

export class WorkItemClaimError extends Error {
  constructor(
    readonly code: 'invalid_input' | 'forbidden' | 'conflict' | 'unavailable',
    message: string,
  ) {
    super(message);
    this.name = 'WorkItemClaimError';
  }
}

interface ItemTarget {
  workItemId: string;
  expectedVersion?: number;
  /** Only this explicit object is recorded; loose fields on the input never are. */
  attribution?: WorkItemClaimAttribution;
}

interface ClaimMutation {
  readonly workItemId: string;
  db: DatabaseInterface;
  item: WorkItem;
  actor: WorkItemClaimActor;
  principal: ClaimPrincipal;
  lane: LockedWorkItemWorkflow['lane'];
  claims: WorkItemClaimCollection;
  claim: WorkItemClaim | null;
  attribution: WorkItemClaimAttribution;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_LEASE_MS = 24 * 60 * 60 * 1000;

function validId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function assertInput(actor: WorkItemClaimActor, target: ItemTarget): void {
  if (
    !validId(actor?.tenantId) ||
    !validId(actor?.userId) ||
    !validId(target?.workItemId) ||
    (target.expectedVersion !== undefined &&
      (!Number.isSafeInteger(target.expectedVersion) ||
        target.expectedVersion < 0))
  )
    throw new WorkItemClaimError(
      'invalid_input',
      'Invalid claim identity or work item version.',
    );
}

function leaseLength(ms: unknown): number {
  if (
    typeof ms !== 'number' ||
    !Number.isSafeInteger(ms) ||
    ms <= 0 ||
    ms > MAX_LEASE_MS
  )
    throw new WorkItemClaimError(
      'invalid_input',
      'Lease duration must be 1 to 86400000 milliseconds.',
    );
  return ms;
}

function assertClaimDatabase(db: DatabaseInterface): void {
  if (db.engine === 'duckdb')
    throw new WorkItemClaimError(
      'unavailable',
      'Work item claims require the identity schema on SQLite or PostgreSQL.',
    );
}

async function executorTimeMs(db: DatabaseInterface): Promise<number> {
  // PostgreSQL CURRENT_TIMESTAMP is pinned at transaction start, possibly
  // before waiting on a competing writer. SQLite's 'now' is statement time.
  const sql = usesPostgresDialect(db)
    ? 'SELECT FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint AS now_ms'
    : "SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000 + CAST(substr(strftime('%f', 'now'), 4, 3) AS INTEGER) AS now_ms";
  const { rows } = await db.query(sql);
  const timestamp = Number(rows[0]?.now_ms ?? NaN);
  if (!Number.isSafeInteger(timestamp))
    throw new Error(
      'Work item claims require an executor clock in milliseconds.',
    );
  return timestamp;
}

function expired(claim: WorkItemClaim, now: number): boolean {
  return (
    claim.kind === 'agent' &&
    claim.expiresAtMs !== null &&
    claim.expiresAtMs <= now
  );
}

function active(claim: WorkItemClaim | null, now: number): boolean {
  return !!claim && claim.state === 'active' && !expired(claim, now);
}

/**
 * The item's claim if it is active and, for an agent lease, unexpired under
 * the executor clock; otherwise null. Read it on the transaction that will act
 * on the answer, after the canonical item lock.
 */
export async function readLiveWorkItemClaim(
  db: DatabaseInterface,
  tenantId: string,
  workItemId: string,
): Promise<WorkItemClaim | null> {
  assertClaimDatabase(db);
  assertTenantReadAllowed(tenantId, 'Work item claims');
  const claims = await WorkItemClaimCollection.create({ db });
  const claim = await claims.get({ tenantId, workItemId }, { cache: false });
  return claim && active(claim, await executorTimeMs(db)) ? claim : null;
}

/** Whether a live claim belongs to exactly this principal. */
function heldBy(claim: WorkItemClaim, principal: ClaimPrincipal): boolean {
  return (
    claim.holderUserId === principal.userId &&
    claim.holderProfileId === principal.profileId &&
    claim.kind === principal.kind
  );
}

function claimSnapshot(claim: WorkItemClaim) {
  return {
    holderUserId: claim.holderUserId,
    holderProfileId: claim.holderProfileId,
    kind: claim.kind,
    state: claim.state,
    generation: claim.generation,
    version: claim.version,
    expiresAtMs: claim.expiresAtMs,
  };
}

/** A global profile must still resolve to exactly the acting user. */
async function profileBelongsOnlyTo(
  db: DatabaseInterface,
  principal: ClaimPrincipal,
): Promise<boolean> {
  const { rows } = await db.query(
    'SELECT id FROM users WHERE profile_id = ?',
    principal.profileId,
  );
  return rows.length === 1 && String(rows[0].id) === principal.userId;
}

async function isEligible(
  db: DatabaseInterface,
  actor: WorkItemClaimActor,
  principal: ClaimPrincipal,
  workItemId: string,
  lock: boolean,
): Promise<boolean> {
  const assignments = await WorkItemAssignmentCollection.create({ db });
  const assignment = await assignments.get(
    { workItemId, tenantId: actor.tenantId },
    { cache: false },
  );
  if (assignment?.profileId)
    return (
      !assignment.groupId &&
      assignment.profileId === principal.profileId &&
      (await profileBelongsOnlyTo(db, principal))
    );
  if (assignment?.groupId)
    return belongsToTenantGroup(db, actor, assignment.groupId, lock);
  return true;
}

async function assertClaimHolder(
  db: DatabaseInterface,
  actor: WorkItemClaimActor,
  principal: ClaimPrincipal,
  claim: WorkItemClaim,
): Promise<void> {
  if (
    claim.holderUserId !== principal.userId ||
    claim.holderProfileId !== principal.profileId ||
    claim.kind !== principal.kind ||
    !(await isEligible(db, actor, principal, claim.workItemId, true))
  )
    throw new WorkItemClaimError(
      'forbidden',
      'Actor no longer holds this claim.',
    );
}

/** Enforce the claim boundary of a workflow mutation after the workflow and item locks. */
export async function assertWorkItemClaimAllowsMove(
  tx: DatabaseInterface,
  input: {
    tenantId: string;
    workItemId: string;
    actorId: string;
    claimGeneration?: number;
    claimVersion?: number;
  },
): Promise<void> {
  assertClaimDatabase(tx);
  if (!isDatabaseTransactionActive(tx) && !isTransactionHandle(tx))
    throw new Error(
      'Claim fences require a transaction and canonical item lock.',
    );
  const { tenantId, workItemId, claimGeneration, claimVersion } = input;
  const actor = { tenantId, userId: input.actorId };
  assertInput(actor, { workItemId });
  assertTenantReadAllowed(tenantId, 'Workflow claim fence');
  const principal = await readClaimPrincipal(tx, actor, true);
  if (!principal)
    throw new WorkItemClaimError(
      'forbidden',
      'Actor may not move this work item.',
    );
  const claims = await WorkItemClaimCollection.create({ db: tx });
  const claim = await claims.get({ tenantId, workItemId }, { cache: false });
  if (
    principal.kind === 'human' &&
    claimGeneration === undefined &&
    claimVersion === undefined &&
    (claim?.state !== 'active' ||
      (claim.kind === 'agent' && expired(claim, await executorTimeMs(tx))))
  )
    return;

  if (
    claim?.state !== 'active' ||
    claim.generation !== claimGeneration ||
    claim.version !== claimVersion
  )
    throw new WorkItemClaimError(
      'conflict',
      'Workflow move requires the current claim fence.',
    );
  await assertClaimHolder(tx, actor, principal, claim);
  if (claim.kind === 'agent' && expired(claim, await executorTimeMs(tx)))
    throw new WorkItemClaimError('conflict', 'Agent lease expired.');
}

/** Tenant-authorized assignment and claim operations on the canonical item lock. */
export class WorkItemClaimsService {
  constructor(private readonly options: WorkItemClaimsOptions) {
    assertClaimDatabase(options.db);
  }

  /** Advisory queue predicate. Acquire rechecks all conditions under locks. */
  async isClaimable(
    actor: WorkItemClaimActor,
    workItemId: string,
  ): Promise<boolean> {
    assertInput(actor, { workItemId });
    workItemId = workItemId.toLowerCase();
    actor = Object.freeze({
      tenantId: actor.tenantId.toLowerCase(),
      userId: actor.userId.toLowerCase(),
    });
    const { db, authorize } = this.options;
    assertTenantReadAllowed(actor.tenantId, 'Work item claims');
    return withTenant({ tenantId: actor.tenantId }, async () => {
      const where = { tenantId: actor.tenantId, workItemId };
      const placement = await readWorkItemWorkflow(
        db,
        actor.tenantId,
        workItemId,
      );
      if (!placement?.lane?.claimable) return false;
      const items = await WorkItemCollection.create({ db });
      const item = await items.get(
        { tenantId: actor.tenantId, id: workItemId },
        { cache: false },
      );
      if (!item) return false;
      const principal = await readClaimPrincipal(db, actor, false);
      if (
        !principal ||
        (await authorize({
          actor,
          operation: 'acquire',
          workItem: item,
          db,
        })) !== true
      )
        return false;
      if (!(await isEligible(db, actor, principal, workItemId, false)))
        return false;
      const claims = await WorkItemClaimCollection.create({ db });
      return !active(
        await claims.get(where, { cache: false }),
        await executorTimeMs(db),
      );
    });
  }

  /**
   * The actor's own live claim on the item, with its generation, version,
   * lease deadline and attribution, so a holder that lost a response can
   * continue. Returns null when the item has no live claim or another
   * principal holds it; another holder's claim is never revealed.
   */
  async current(
    actor: WorkItemClaimActor,
    workItemId: string,
  ): Promise<WorkItemClaim | null> {
    assertInput(actor, { workItemId });
    workItemId = workItemId.toLowerCase();
    actor = Object.freeze({
      tenantId: actor.tenantId.toLowerCase(),
      userId: actor.userId.toLowerCase(),
    });
    const { db, authorize } = this.options;
    assertTenantReadAllowed(actor.tenantId, 'Work item claims');
    return withTenant({ tenantId: actor.tenantId }, async () => {
      const items = await WorkItemCollection.create({ db });
      const item = await items.get(
        { tenantId: actor.tenantId, id: workItemId },
        { cache: false },
      );
      if (!item) return null;
      const principal = await readClaimPrincipal(db, actor, false);
      if (
        !principal ||
        (await authorize({
          actor,
          operation: 'current',
          workItem: item,
          db,
        })) !== true
      )
        throw new WorkItemClaimError(
          'forbidden',
          'Actor may not read work item claims.',
        );
      const claim = await readLiveWorkItemClaim(db, actor.tenantId, workItemId);
      return claim && heldBy(claim, principal) ? claim : null;
    });
  }

  /** Set or clear the assignment. A live holder must first release or be revoked. */
  assign(
    actor: WorkItemClaimActor,
    input: ItemTarget & {
      expectedVersion: number;
      target: WorkItemAssignmentTarget;
    },
  ): Promise<WorkItemAssignment> {
    const requestedTarget = input?.target;
    const target = requestedTarget && { ...requestedTarget };
    const expectedVersion = input?.expectedVersion;
    return this.mutate(actor, input, 'assign', async (ctx) => {
      const { db, actor, claim, workItemId } = ctx;
      let profileId: string | null = null;
      let groupId: string | null = null;
      if (!Number.isSafeInteger(expectedVersion))
        throw new WorkItemClaimError(
          'invalid_input',
          'Assignment requires the work item version.',
        );
      if (target !== null) {
        if (target?.kind === 'person' && validId(target.profileId)) {
          profileId = target.profileId.toLowerCase();
          if (!(await isAssignablePerson(db, actor.tenantId, profileId)))
            throw new WorkItemClaimError(
              'forbidden',
              'Assignment target is unavailable.',
            );
        } else if (target?.kind === 'group' && validId(target.groupId)) {
          groupId = target.groupId.toLowerCase();
          if (!(await isTenantGroup(db, actor.tenantId, groupId, true)))
            throw new WorkItemClaimError(
              'forbidden',
              'Assignment target is unavailable.',
            );
        } else {
          throw new WorkItemClaimError(
            'invalid_input',
            'Invalid assignment target.',
          );
        }
      }
      if (active(claim, await executorTimeMs(db)))
        throw new WorkItemClaimError('conflict', 'Work item has a live claim.');

      const assignments = await WorkItemAssignmentCollection.create({ db });
      const where = { tenantId: actor.tenantId, workItemId };
      const previous = await assignments.get(where, { cache: false });
      const from = previous
        ? { profileId: previous.profileId, groupId: previous.groupId }
        : null;
      const stale =
        claim?.state === 'active'
          ? await this.endClaim(ctx, claim, 'expired')
          : null;
      const assignment = previous ?? (await assignments.prepare(where));
      Object.assign(assignment, where);
      assignment.profileId = profileId;
      assignment.groupId = groupId;
      await saveClaimRecord(assignment);
      await this.append(ctx, 'assignment_changed', {
        from,
        to: { profileId, groupId },
        expiredClaim: stale ? claimSnapshot(stale) : null,
      });
      return assignment;
    });
  }

  /** Claim a lane item as a human, or lease it as a tenant service principal. */
  async acquire(
    actor: WorkItemClaimActor,
    input: ItemTarget & { attribution?: WorkItemClaimAttribution } & {
      leaseMs?: number;
      /**
       * Caller-owned key that makes the acquisition replayable. Repeating it
       * with the same item, expected version and lease returns the claim it
       * acquired while that claim is still live and held by the actor.
       */
      requestKey?: string;
    },
  ): Promise<WorkItemClaim> {
    const requestedLeaseMs = input?.leaseMs;
    if (requestedLeaseMs !== undefined) leaseLength(requestedLeaseMs);
    if (input?.requestKey !== undefined)
      return this.acquireOnce(actor, input, input.requestKey);
    return this.mutate(
      actor,
      input,
      'acquire',
      async (ctx) => {
        const { db, item, principal, claim, workItemId } = ctx;
        if (!ctx.lane?.claimable)
          throw new WorkItemClaimError(
            'unavailable',
            'Work item is not in a claimable lane.',
          );
        if (!(await isEligible(db, ctx.actor, principal, workItemId, true)))
          throw new WorkItemClaimError(
            'forbidden',
            'Actor is outside the current assignment.',
          );
        const leaseMs =
          principal.kind === 'agent' ? leaseLength(requestedLeaseMs) : null;
        if (principal.kind === 'human' && requestedLeaseMs !== undefined)
          throw new WorkItemClaimError(
            'invalid_input',
            'Human claims do not take a lease.',
          );
        const now = await executorTimeMs(db);
        if (active(claim, now))
          throw new WorkItemClaimError(
            'conflict',
            'Work item has a live claim.',
          );

        const previous = claim ? claimSnapshot(claim) : null;
        const next =
          claim ??
          (await ctx.claims.prepare({
            tenantId: ctx.actor.tenantId,
            workItemId,
          }));
        Object.assign(next, {
          tenantId: ctx.actor.tenantId,
          workItemId,
          holderUserId: principal.userId,
          holderProfileId: principal.profileId,
          kind: principal.kind,
          state: 'active',
          generation: item.version,
          version: item.version,
          expiresAtMs: leaseMs === null ? null : now + leaseMs,
        });
        // A new claim starts from its own attribution, not the previous holder's.
        for (const key of ATTRIBUTION_KEYS)
          next[key] = ctx.attribution[key] ?? null;
        await saveClaimRecord(next);
        await this.append(ctx, 'claim_acquired', {
          claim: claimSnapshot(next),
          expiredClaim:
            previous?.state === 'active'
              ? { ...previous, state: 'expired' }
              : null,
        });
        return next;
      },
      requestedLeaseMs,
    );
  }

  private async acquireOnce(
    actor: WorkItemClaimActor,
    input: ItemTarget & { attribution?: WorkItemClaimAttribution } & {
      leaseMs?: number;
    },
    requestKey: string,
  ): Promise<WorkItemClaim> {
    assertInput(actor, input);
    if (!boundedString(requestKey, 256))
      throw new WorkItemClaimError('invalid_input', 'Invalid request key.');
    const scope = Object.freeze({
      tenantId: actor.tenantId.toLowerCase(),
      userId: actor.userId.toLowerCase(),
    });
    const workItemId = input.workItemId.toLowerCase();
    const { db, authorize } = this.options;
    let claim: WorkItemClaim | null = null;
    try {
      await applyWorkItemRequest(
        db,
        { tenantId: scope.tenantId, callerId: scope.userId },
        'claim',
        requestKey,
        {
          workItemId,
          expectedVersion: input.expectedVersion ?? null,
          leaseMs: input.leaseMs ?? null,
        },
        async (tx) => {
          // The request lock is held; the nested acquire reuses this transaction.
          claim = await new WorkItemClaimsService({
            ...this.options,
            db: tx,
          }).acquire(scope, {
            workItemId,
            expectedVersion: input.expectedVersion,
            leaseMs: input.leaseMs,
            attribution: input.attribution,
          });
          return { workItemId, generation: claim.generation };
        },
        async (tx, receipt) => {
          // Replay reads the claim; it never advances the item version.
          const items = await WorkItemCollection.create({ db: tx });
          const item = await items.get(
            { tenantId: scope.tenantId, id: workItemId },
            { cache: false },
          );
          const principal = await readClaimPrincipal(tx, scope, true);
          if (
            !item ||
            !principal ||
            (await authorize({
              actor: scope,
              operation: 'acquire',
              workItem: item,
              db: tx,
              ...(input.leaseMs !== undefined && { leaseMs: input.leaseMs }),
            })) !== true
          )
            throw new WorkItemClaimError(
              'forbidden',
              'Actor may not modify work item claims.',
            );
          const live = await readLiveWorkItemClaim(
            tx,
            scope.tenantId,
            workItemId,
          );
          if (
            !live ||
            !heldBy(live, principal) ||
            live.generation !== receipt.generation
          )
            throw new WorkItemClaimError(
              'conflict',
              'The claim acquired with this request key has ended.',
            );
          claim = live;
          return receipt;
        },
      );
    } catch (error) {
      if (error instanceof WorkItemRequestConflict)
        throw new WorkItemClaimError('conflict', error.message);
      throw error;
    }
    if (!claim) throw new Error('The claim request returned no claim.');
    return claim;
  }

  /** Renew a live agent lease and issue a new version for the same generation. */
  async heartbeat(
    actor: WorkItemClaimActor,
    input: WorkItemClaimFence & { attribution?: WorkItemClaimAttribution } & {
      leaseMs: number;
    },
  ): Promise<WorkItemClaim> {
    const requestedLeaseMs = leaseLength(input?.leaseMs);
    return this.changeClaim(
      actor,
      input,
      'heartbeat',
      async (ctx, claim, now) => {
        if (
          !ctx.lane ||
          ctx.lane.terminal ||
          claim.kind !== 'agent' ||
          claim.expiresAtMs === null
        )
          throw new WorkItemClaimError(
            'unavailable',
            'Current claim cannot be renewed.',
          );
        const previous = claimSnapshot(claim);
        claim.expiresAtMs = Math.max(
          claim.expiresAtMs,
          now + leaseLength(requestedLeaseMs),
        );
        claim.version = ctx.item.version;
        this.applyAttribution(ctx, claim);
        await saveClaimRecord(claim);
        await this.append(ctx, 'claim_renewed', {
          from: previous,
          claim: claimSnapshot(claim),
        });
        return claim;
      },
      requestedLeaseMs,
    );
  }

  /** Release the caller's current live claim. */
  release(
    actor: WorkItemClaimActor,
    input: WorkItemClaimFence & { attribution?: WorkItemClaimAttribution },
  ): Promise<WorkItemClaim> {
    return this.changeClaim(actor, input, 'release', (ctx, claim) =>
      this.finish(ctx, claim, 'released', 'claim_released'),
    );
  }

  /** Close a timed-out claim using separately authorized host recovery. */
  expire(
    actor: WorkItemClaimActor,
    input: WorkItemClaimFence & { attribution?: WorkItemClaimAttribution },
  ): Promise<WorkItemClaim> {
    return this.changeClaim(actor, input, 'expire', (ctx, claim) =>
      this.finish(ctx, claim, 'expired', 'claim_expired'),
    );
  }

  /** Host-authorized recovery of a live claim, including an orphaned human claim. */
  revoke(
    actor: WorkItemClaimActor,
    input: WorkItemClaimFence & { attribution?: WorkItemClaimAttribution },
  ): Promise<WorkItemClaim> {
    return this.changeClaim(actor, input, 'revoke', (ctx, claim) =>
      this.finish(ctx, claim, 'released', 'claim_revoked'),
    );
  }

  private async changeClaim(
    actor: WorkItemClaimActor,
    input: WorkItemClaimFence & { attribution?: WorkItemClaimAttribution },
    operation: 'heartbeat' | 'release' | 'expire' | 'revoke',
    change: (
      ctx: ClaimMutation,
      claim: WorkItemClaim,
      now: number,
    ) => Promise<WorkItemClaim>,
    leaseMs?: number,
  ): Promise<WorkItemClaim> {
    const { generation, version } = input ?? {};
    if (
      !Number.isSafeInteger(generation) ||
      generation < 1 ||
      !Number.isSafeInteger(version) ||
      version < generation
    )
      throw new WorkItemClaimError('invalid_input', 'Invalid claim fence.');
    return this.mutate(
      actor,
      input,
      operation,
      async (ctx) => {
        const { claim, principal } = ctx;
        if (
          claim?.state !== 'active' ||
          claim.generation !== generation ||
          claim.version !== version
        )
          throw new WorkItemClaimError(
            'conflict',
            'Work item claim has changed.',
          );

        if (operation === 'heartbeat' || operation === 'release')
          await assertClaimHolder(ctx.db, ctx.actor, principal, claim);
        // Group membership may have been locked only after the initial clock sample.
        const now = await executorTimeMs(ctx.db);
        const timedOut = expired(claim, now);
        if ((operation === 'expire') !== timedOut)
          throw new WorkItemClaimError(
            'conflict',
            timedOut ? 'Agent lease expired.' : 'Work item claim is live.',
          );
        return change(ctx, claim, now);
      },
      leaseMs,
    );
  }

  private async finish(
    ctx: ClaimMutation,
    claim: WorkItemClaim,
    state: 'released' | 'expired',
    event: 'claim_released' | 'claim_expired' | 'claim_revoked',
  ) {
    const from = claimSnapshot(claim);
    await this.endClaim(ctx, claim, state);
    await this.append(ctx, event, { from, claim: claimSnapshot(claim) });
    return claim;
  }

  private async endClaim(
    ctx: ClaimMutation,
    claim: WorkItemClaim,
    state: 'released' | 'expired',
  ) {
    claim.state = state;
    claim.version = ctx.item.version;
    this.applyAttribution(ctx, claim);
    await saveClaimRecord(claim);
    return claim;
  }

  /** Later transitions add to or replace what the claim already records. */
  private applyAttribution(ctx: ClaimMutation, claim: WorkItemClaim) {
    for (const key of ATTRIBUTION_KEYS) {
      const value = ctx.attribution[key];
      if (value !== undefined) claim[key] = value;
    }
  }

  private async mutate<T>(
    actor: WorkItemClaimActor,
    target: ItemTarget,
    operation: WorkItemClaimOperation,
    write: (ctx: ClaimMutation) => Promise<T>,
    leaseMs?: number,
  ): Promise<T> {
    assertInput(actor, target);
    const attribution = readAttribution(target.attribution);
    const scope = Object.freeze({
      tenantId: actor.tenantId.toLowerCase(),
      userId: actor.userId.toLowerCase(),
    });
    const workItemId = target.workItemId.toLowerCase();
    const { expectedVersion } = target;
    assertTenantReadAllowed(scope.tenantId, 'Work item claims');
    const { db, authorize } = this.options;
    const operate = async (tx: DatabaseInterface): Promise<T> => {
      const placement = await lockWorkItemWorkflow(
        tx,
        scope.tenantId,
        workItemId,
      );
      const items = await WorkItemCollection.create({ db: tx });
      const item = await items.getForMutation({
        tenantId: scope.tenantId,
        id: workItemId,
        expectedVersion,
      });
      if (!item)
        throw new WorkItemClaimError(
          'conflict',
          'Work item is unavailable or has changed.',
        );
      await assertWorkItemWorkflowCurrent(
        tx,
        scope.tenantId,
        workItemId,
        placement,
      );
      const principal = await readClaimPrincipal(tx, scope, true);
      if (
        !principal ||
        (await authorize({
          actor: scope,
          operation,
          workItem: item,
          db: tx,
          ...(leaseMs !== undefined && { leaseMs }),
        })) !== true
      )
        throw new WorkItemClaimError(
          'forbidden',
          'Actor may not modify work item claims.',
        );
      const claims = await WorkItemClaimCollection.create({ db: tx });
      const claim = await claims.get(
        { tenantId: scope.tenantId, workItemId },
        { cache: false },
      );
      return write({
        workItemId,
        db: tx,
        item,
        actor: scope,
        principal,
        lane: placement?.lane ?? null,
        claims,
        claim,
        attribution,
      });
    };
    // A caller's transaction is reused as-is, like the create and workflow
    // services: the caller owns commit and rollback and must propagate errors.
    return withTenant({ tenantId: scope.tenantId }, () =>
      workflowTransactionActive(db)
        ? operate(db)
        : withEmbeddedWriteTransaction(db, isEmbeddedDatabase(db), operate),
    );
  }

  private async append(
    ctx: ClaimMutation,
    type:
      | 'assignment_changed'
      | 'claim_acquired'
      | 'claim_renewed'
      | 'claim_released'
      | 'claim_expired'
      | 'claim_revoked',
    data: Record<string, unknown>,
  ): Promise<void> {
    const events = await WorkItemEventCollection.create({ db: ctx.db });
    await events.create({
      tenantId: ctx.actor.tenantId,
      workItemId: ctx.workItemId,
      version: ctx.item.version,
      type,
      actorId: ctx.principal.userId,
      data: JSON.stringify(
        Object.keys(ctx.attribution).length > 0
          ? { ...data, attribution: ctx.attribution }
          : data,
      ),
    });
  }
}
