import { digestRunOnceContent } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { WorkItemCollection } from '../collections/WorkItems.js';
import { WorkItemEventCollection } from '../models/WorkItemEvent.js';
import {
  WorkItemOriginCollection,
  type WorkItemOriginKey,
} from '../models/WorkItemOrigin.js';
import {
  assertWorkItemWorkflowCurrent,
  lockWorkItemWorkflow,
} from '../workflows/locking.js';
import {
  applyWorkItemRequest,
  boundedString,
  inWorkItemTenant,
  lockWorkItemIdentity,
  WorkItemAccessDenied,
  type WorkItemCaller,
} from './requests.js';

/** Coordinates are lookup input only. The tenant comes from the authenticated caller. */
export type ExternalWorkItemRef = Omit<WorkItemOriginKey, 'tenantId'>;

export type AuthoritativeWorkItem =
  | { readonly owner: 'remote'; readonly href: string }
  | {
      readonly owner: 'local';
      readonly revision: number;
      readonly status: 'deleted';
    }
  | {
      readonly owner: 'local';
      readonly revision: number;
      readonly status: 'active';
      readonly title: string;
      readonly body?: string;
      readonly href: string;
    };

export type ExternalWorkItemResolution =
  | { readonly owner: 'remote'; readonly href: string }
  | {
      readonly owner: 'local';
      readonly status: 'active';
      readonly workItemId: string;
      readonly href: string;
    }
  | {
      readonly owner: 'local';
      readonly status: 'deleted';
      readonly workItemId: string | null;
    };

export interface WorkItemExternalSourceOptions {
  readonly db: DatabaseInterface;
  /** Authenticate the configured connection and authorize access to these exact coordinates for this caller. */
  resolveSource(input: {
    readonly caller: WorkItemCaller;
    readonly operation: 'read' | 'write';
    readonly ref: ExternalWorkItemRef;
  }): Promise<AuthoritativeWorkItem | null>;
  /** Authorize local Work Item scope, including creation (null id), independently of connector permissions. */
  authorizeItem(input: {
    readonly caller: WorkItemCaller;
    readonly operation: 'read' | 'write';
    readonly workItemId: string | null;
    readonly db: DatabaseInterface;
  }): boolean | Promise<boolean>;
}

export class WorkItemSourceConflict extends Error {
  constructor(message = 'The source revision has conflicting content.') {
    super(message);
    this.name = 'WorkItemSourceConflict';
  }
}

function parseSourceRef(ref: ExternalWorkItemRef): ExternalWorkItemRef {
  if (
    !ref ||
    Object.keys(ref).length !== 3 ||
    !Object.hasOwn(ref, 'connectionId') ||
    !Object.hasOwn(ref, 'sourceType') ||
    !Object.hasOwn(ref, 'externalId') ||
    !boundedString(ref.connectionId, 128) ||
    !boundedString(ref.sourceType, 64) ||
    !boundedString(ref.externalId, 512)
  ) {
    throw new TypeError('Invalid external work item reference.');
  }
  return {
    connectionId: ref.connectionId,
    sourceType: ref.sourceType,
    externalId: ref.externalId,
  };
}

function directHref(href: string): string {
  if (
    !boundedString(href, 2048) ||
    !href.startsWith('https://') ||
    href.includes('\\') ||
    /\s/u.test(href)
  ) {
    throw new TypeError('Invalid external work item link.');
  }
  const url = new URL(href);
  if (url.username || url.password || !url.hostname || url.href.length > 2048) {
    throw new TypeError('Invalid external work item link.');
  }
  return url.href;
}

function sourceSnapshot(source: AuthoritativeWorkItem): AuthoritativeWorkItem {
  if (source.owner === 'remote')
    return { owner: 'remote', href: directHref(source.href) };
  if (
    source.owner !== 'local' ||
    !Number.isSafeInteger(source.revision) ||
    source.revision < 1
  ) {
    throw new TypeError('Invalid authoritative work item revision.');
  }
  const { revision, status } = source;
  if (status === 'deleted') return { owner: 'local', revision, status };
  if (
    status !== 'active' ||
    !boundedString(source.title, 1024) ||
    (source.body !== undefined &&
      (typeof source.body !== 'string' ||
        source.body.length > 32768 ||
        source.body.includes('\0')))
  ) {
    throw new TypeError('Invalid authoritative work item content.');
  }
  return {
    owner: 'local',
    revision,
    status,
    title: source.title,
    body: source.body ?? '',
    href: directHref(source.href),
  };
}

/** Resolves upstream authority and records source-owned snapshots on the owning deployment. */
export class WorkItemExternalSourceService {
  constructor(private readonly options: WorkItemExternalSourceOptions) {}

  /** Read a canonical local reference or the verified remote owner's direct link. */
  async resolve(
    caller: WorkItemCaller,
    ref: ExternalWorkItemRef,
  ): Promise<ExternalWorkItemResolution | null> {
    const key = parseSourceRef(ref);
    return inWorkItemTenant(caller, async () => {
      const source = await this.options.resolveSource({
        caller,
        operation: 'read',
        ref: key,
      });
      if (!source) return null;
      const verified = sourceSnapshot(source);
      const origins = await WorkItemOriginCollection.create({
        db: this.options.db,
      });
      const origin = await origins.get(
        { tenantId: caller.tenantId, ...key },
        { cache: false },
      );
      if (verified.owner === 'remote') {
        return (await this.canResolveRemoteOwner(
          this.options.db,
          caller,
          'read',
          origin?.workItemId,
        ))
          ? verified
          : null;
      }
      if (
        !origin ||
        (await this.options.authorizeItem({
          caller,
          operation: 'read',
          workItemId: origin.workItemId,
          db: this.options.db,
        })) !== true
      )
        return null;
      // Authority can observe a deletion before a synchronizer commits its local tombstone.
      if (
        verified.status === 'deleted' &&
        verified.revision >= origin.sourceRevision
      )
        return {
          owner: 'local',
          status: 'deleted',
          workItemId: origin.workItemId,
        };
      return this.projectOrigin(origin);
    });
  }

  /** Apply the trusted source's newest snapshot once per caller request. */
  async sync(
    caller: WorkItemCaller,
    input: { readonly ref: ExternalWorkItemRef; readonly requestKey: string },
  ): Promise<ExternalWorkItemResolution> {
    if (!boundedString(input?.requestKey, 256))
      throw new TypeError('Invalid work item request key.');
    const ref = parseSourceRef(input.ref);
    const db = this.options.db;
    return inWorkItemTenant(caller, async () => {
      const source = await this.options.resolveSource({
        caller,
        operation: 'write',
        ref,
      });
      if (!source) throw new WorkItemAccessDenied();
      const snapshot = sourceSnapshot(source);
      const key = { tenantId: caller.tenantId, ...ref };
      const lockSource = (tx: DatabaseInterface) =>
        lockWorkItemIdentity(tx, 'source', digestRunOnceContent(key));
      const checkRemoteOwner = async (tx: DatabaseInterface) => {
        await lockSource(tx);
        const origins = await WorkItemOriginCollection.create({ db: tx });
        const origin = await origins.get(key, { cache: false });
        if (
          !(await this.canResolveRemoteOwner(
            tx,
            caller,
            'write',
            origin?.workItemId,
          ))
        ) {
          throw new WorkItemAccessDenied();
        }
      };
      const load = async (tx: DatabaseInterface, authorize: boolean) => {
        const origins = await WorkItemOriginCollection.create({ db: tx });
        const origin = await origins.get({ ...key }, { cache: false });
        if (
          !origin ||
          (authorize &&
            (await this.options.authorizeItem({
              caller,
              operation: 'write',
              workItemId: origin.workItemId,
              db: tx,
            })) !== true)
        ) {
          throw new WorkItemAccessDenied();
        }
        return this.projectOrigin(origin);
      };
      return applyWorkItemRequest(
        db,
        caller,
        'sync-source',
        input.requestKey,
        ref,
        async (tx) => {
          if (snapshot.owner === 'remote') {
            await checkRemoteOwner(tx);
            return snapshot;
          }
          await lockSource(tx);
          await this.applySnapshot(tx, caller, key, snapshot);
          return load(tx, false);
        },
        async (tx, previous) => {
          if (snapshot.owner === 'remote') await checkRemoteOwner(tx);
          if (previous.owner !== snapshot.owner) {
            throw new WorkItemSourceConflict(
              'The source owner changed. Use a new request key.',
            );
          }
          return snapshot.owner === 'remote' ? snapshot : load(tx, true);
        },
      );
    });
  }

  private async canResolveRemoteOwner(
    db: DatabaseInterface,
    caller: WorkItemCaller,
    operation: 'read' | 'write',
    workItemId: string | null | undefined,
  ): Promise<boolean> {
    if (!workItemId) return true;
    if (
      (await this.options.authorizeItem({
        caller,
        operation,
        workItemId,
        db,
      })) !== true
    ) {
      return false;
    }
    // A source tombstone retains the native item and its independent lifecycle.
    throw new WorkItemSourceConflict(
      'The source is still bound to a local work item. Reconcile local ownership before handoff.',
    );
  }

  private projectOrigin(origin: {
    workItemId: string | null;
    deletedAt: Date | null;
    href: string | null;
  }): ExternalWorkItemResolution {
    if (origin.deletedAt)
      return {
        owner: 'local',
        status: 'deleted',
        workItemId: origin.workItemId,
      };
    if (!origin.workItemId || !origin.href)
      throw new WorkItemSourceConflict(
        'The active work item origin is incomplete.',
      );
    return {
      owner: 'local',
      status: 'active',
      workItemId: origin.workItemId,
      href: directHref(origin.href),
    };
  }

  private async applySnapshot(
    tx: DatabaseInterface,
    caller: WorkItemCaller,
    key: WorkItemOriginKey,
    snapshot: Extract<AuthoritativeWorkItem, { owner: 'local' }>,
  ) {
    const origins = await WorkItemOriginCollection.create({ db: tx });
    const origin = await origins.get({ ...key }, { cache: false });
    const existingId = origin?.workItemId ?? null;
    if (
      (await this.options.authorizeItem({
        caller,
        operation: 'write',
        workItemId: existingId,
        db: tx,
      })) !== true
    ) {
      throw new WorkItemAccessDenied();
    }
    const digest = digestRunOnceContent(snapshot);
    if (origin && snapshot.revision <= origin.sourceRevision) {
      if (
        snapshot.revision === origin.sourceRevision &&
        origin.sourceDigest !== digest
      )
        throw new WorkItemSourceConflict();
      return;
    }
    const items = await WorkItemCollection.create({ db: tx });
    const locked = existingId
      ? await lockWorkItemWorkflow(tx, key.tenantId, existingId)
      : null;
    let item = existingId
      ? await items.getForMutation({ tenantId: key.tenantId, id: existingId })
      : null;
    if (existingId && !item)
      throw new WorkItemSourceConflict(
        'The source work item is no longer available.',
      );
    if (existingId)
      await assertWorkItemWorkflowCurrent(tx, key.tenantId, existingId, locked);
    if (snapshot.status === 'active') {
      if (item) {
        item.title = snapshot.title;
        item.body = snapshot.body ?? '';
        await item.save();
      } else {
        item = await items.create({
          tenantId: key.tenantId,
          title: snapshot.title,
          body: snapshot.body ?? '',
        });
      }
    }
    const values = {
      workItemId: item?.id ?? null,
      sourceRevision: snapshot.revision,
      sourceDigest: digest,
      deletedAt: snapshot.status === 'deleted' ? new Date() : null,
      href: snapshot.status === 'active' ? snapshot.href : null,
    };
    if (origin) {
      Object.assign(origin, values);
      await origin.save();
    } else {
      await origins.create({ ...key, ...values, _insertOnly: true });
    }
    if (item?.id) {
      const events = await WorkItemEventCollection.create({ db: tx });
      await events.create({
        tenantId: key.tenantId,
        workItemId: item.id,
        version: item.version,
        actorId: caller.callerId,
        type:
          snapshot.status === 'deleted' ? 'source-deleted' : 'source-synced',
        data: JSON.stringify({
          connectionId: key.connectionId,
          sourceType: key.sourceType,
          externalId: key.externalId,
          revision: snapshot.revision,
        }),
      });
    }
  }
}
