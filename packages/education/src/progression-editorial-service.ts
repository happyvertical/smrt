import { randomUUID } from 'node:crypto';
import {
  isEmbeddedDatabase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  type AppendProgressionInput,
  type AppendProgressionMappingInput,
  type ProgressionContent,
  type ProgressionEditorialAction,
  type ProgressionEditorialActor,
  ProgressionEditorialAuthorizationError,
  type ProgressionEditorialAuthorizer,
  ProgressionEditorialConflictError,
  ProgressionEditorialValidationError,
  type ProgressionMappingContent,
  type ProgressionMappingSelector,
  type ProgressionMappingView,
  type ProgressionSelector,
  type ProgressionView,
} from './progression-editorial-contracts.js';
import './progression-editorial-models.js';
import {
  checkPinnedContent,
  editorialKey,
  editorialRevision,
  mappingContent,
  mappingSelector,
  progressionContent,
} from './progression-editorial-validation.js';

type Row = Record<string, unknown>;
type Executor = DatabaseInterface;
type SelectedKey = { progressionKey: string; revision?: number };
type MappingInput = Omit<
  AppendProgressionMappingInput,
  keyof ProgressionSelector
>;

function decode<T>(row: Row): T {
  const parsed: unknown = JSON.parse(String(row.content_json));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Invalid stored editorial content');
  return parsed as T;
}

function recordMetadata(row: Row) {
  return {
    authorUserId: String(row.author_user_id),
    recordedAt: new Date(row.created_at as Date | string).toISOString(),
  };
}

function progressionView(row: Row): ProgressionView {
  return {
    ...decode<Required<ProgressionContent>>(row),
    progressionKey: String(row.progression_key),
    revision: Number(row.revision),
    ...recordMetadata(row),
  };
}

function mappingView(
  row: Row,
  selector: ProgressionMappingSelector,
): ProgressionMappingView {
  return {
    ...decode<ProgressionMappingContent>(row),
    ...selector,
    mappingRevision: Number(row.mapping_revision),
    ...recordMetadata(row),
  };
}

function nextRevision(current: number | null, expected: number | null) {
  if (expected !== null) editorialRevision(expected, 'expected revision');
  if (current !== expected) throw new ProgressionEditorialConflictError();
  return editorialRevision((current ?? 0) + 1, 'next revision');
}

async function appendRow(
  tx: Executor,
  table: 'editorial_progression_revisions' | 'editorial_progression_mappings',
  actor: ProgressionEditorialActor,
  attributes: Row,
  content: object,
) {
  const id = randomUUID();
  const recordedAt = new Date().toISOString();
  const contentJson = JSON.stringify(content);
  if (Buffer.byteLength(contentJson, 'utf8') > 8 * 1024 * 1024)
    throw new ProgressionEditorialValidationError(
      'Editorial snapshot exceeds 8 MiB',
    );
  const row = {
    ...attributes,
    id,
    slug: id,
    context: '',
    created_at: recordedAt,
    updated_at: recordedAt,
    content_json: contentJson,
    tenant_id: actor.tenantId,
    author_user_id: actor.actorUserId,
  };
  try {
    await tx.insert(table, row);
  } catch (error) {
    const e = error as { code?: unknown; message?: unknown } | null;
    if (
      e?.code === '23505' ||
      /unique constraint failed|duplicate key|violates unique constraint/i.test(
        String(e?.message ?? ''),
      )
    )
      throw new ProgressionEditorialConflictError();
    throw error;
  }
  return row;
}

async function readProgression(
  tx: Executor,
  tenantId: string,
  selector: SelectedKey,
) {
  const { progressionKey, revision } = selector;
  if (revision !== undefined)
    return tx.get('editorial_progression_revisions', {
      tenant_id: tenantId,
      progression_key: progressionKey,
      revision,
    });
  return tx.single`
    SELECT * FROM editorial_progression_revisions
    WHERE tenant_id = ${tenantId} AND progression_key = ${progressionKey}
    ORDER BY revision DESC LIMIT 1
  `;
}

function mappingScope(
  tenantId: string,
  progressionRevisionId: string,
  selector: ProgressionMappingSelector,
) {
  return {
    tenant_id: tenantId,
    progression_revision_id: progressionRevisionId,
    jurisdiction: selector.jurisdiction,
    source: selector.source,
    effective_period: selector.effectivePeriod,
    edition_key: selector.editionKey ?? '',
    edition_revision: selector.editionRevision ?? 0,
  };
}

async function readMapping(
  tx: Executor,
  scope: ReturnType<typeof mappingScope>,
  mappingRevision?: number,
) {
  if (mappingRevision !== undefined)
    return tx.get('editorial_progression_mappings', {
      ...scope,
      mapping_revision: mappingRevision,
    });
  return tx.single`
    SELECT * FROM editorial_progression_mappings
    WHERE tenant_id = ${scope.tenant_id}
      AND progression_revision_id = ${scope.progression_revision_id}
      AND jurisdiction = ${scope.jurisdiction}
      AND source = ${scope.source}
      AND effective_period = ${scope.effective_period}
      AND edition_key = ${scope.edition_key}
      AND edition_revision = ${scope.edition_revision}
    ORDER BY mapping_revision DESC LIMIT 1
  `;
}

/** Tenant-bound editorial snapshots and regional mappings. The host supplies live authorization. */
export class ProgressionEditorialService {
  constructor(
    private readonly db: DatabaseInterface,
    private readonly authorize: ProgressionEditorialAuthorizer,
  ) {}

  private async run<T>(
    actor: ProgressionEditorialActor,
    operation: (tx: Executor, actor: ProgressionEditorialActor) => Promise<T>,
  ): Promise<T> {
    const context = getCurrentTenant();
    if (
      !context ||
      context.superAdminBypass ||
      typeof actor?.tenantId !== 'string' ||
      !actor.tenantId.trim() ||
      typeof actor.actorUserId !== 'string' ||
      !actor.actorUserId.trim() ||
      context.tenantId !== actor.tenantId ||
      context.userId !== actor.actorUserId
    )
      throw new ProgressionEditorialAuthorizationError();
    const principal = {
      tenantId: actor.tenantId,
      actorUserId: actor.actorUserId,
    };
    return withEmbeddedWriteTransaction(
      this.db,
      isEmbeddedDatabase(this.db),
      (tx) => operation(tx, principal),
    );
  }

  private async check(
    tx: Executor,
    actor: ProgressionEditorialActor,
    action: ProgressionEditorialAction,
    selector: SelectedKey | ProgressionMappingSelector,
  ) {
    if (
      (await this.authorize({
        ...actor,
        ...selector,
        action,
        executor: tx,
      })) !== true
    )
      throw new ProgressionEditorialAuthorizationError();
  }

  /** Append a snapshot if the current editorial revision matches. */
  appendProgression(
    actor: ProgressionEditorialActor,
    input: AppendProgressionInput,
  ): Promise<ProgressionView> {
    return this.run(actor, async (tx, principal) =>
      progressionView(await this.writeProgression(tx, principal, input)),
    );
  }

  /** Append a snapshot and its first mapping together in one transaction. */
  appendProgressionWithMapping(
    actor: ProgressionEditorialActor,
    input: AppendProgressionInput,
    mapping: MappingInput,
  ): Promise<{
    progression: ProgressionView;
    mapping: ProgressionMappingView;
  }> {
    return this.run(actor, async (tx, principal) => {
      const row = await this.writeProgression(tx, principal, input);
      const progression = progressionView(row);
      const insertedMapping = await this.writeMapping(tx, principal, {
        ...mapping,
        progressionKey: progression.progressionKey,
        revision: progression.revision,
      });
      return { progression, mapping: insertedMapping };
    });
  }

  getProgression(
    actor: ProgressionEditorialActor,
    input: ProgressionSelector,
  ): Promise<ProgressionView | null> {
    return this.run(actor, async (tx, principal) => {
      const selector = {
        progressionKey: editorialKey(input.progressionKey, 'progression key'),
        revision: editorialRevision(input.revision, 'progression revision'),
      };
      await this.check(tx, principal, 'education.progression.read', selector);
      const row = await readProgression(tx, principal.tenantId, selector);
      return row ? progressionView(row) : null;
    });
  }

  getLatestProgression(
    actor: ProgressionEditorialActor,
    input: Pick<ProgressionSelector, 'progressionKey'>,
  ): Promise<ProgressionView | null> {
    return this.run(actor, async (tx, principal) => {
      const selector = {
        progressionKey: editorialKey(input.progressionKey, 'progression key'),
      };
      await this.check(tx, principal, 'education.progression.read', selector);
      const row = await readProgression(tx, principal.tenantId, selector);
      return row ? progressionView(row) : null;
    });
  }

  private async writeProgression(
    tx: Executor,
    actor: ProgressionEditorialActor,
    input: AppendProgressionInput,
  ) {
    const progressionKey = editorialKey(
      input.progressionKey,
      'progression key',
    );
    const { expectedRevision } = input;
    await this.check(tx, actor, 'education.progression.author', {
      progressionKey,
    });
    const head = await readProgression(tx, actor.tenantId, { progressionKey });
    const revision = nextRevision(
      head ? Number(head.revision) : null,
      expectedRevision,
    );
    const content = progressionContent(input);
    if (head) {
      checkPinnedContent(content, decode<Required<ProgressionContent>>(head));
      // A dropped record stays immutable if a later snapshot brings its reference back.
      let before = Number(head.revision);
      while (before > 1) {
        const older = await tx.many`
          SELECT revision, content_json FROM editorial_progression_revisions
          WHERE tenant_id = ${actor.tenantId} AND progression_key = ${progressionKey}
            AND revision < ${before}
          ORDER BY revision DESC LIMIT 8
        `;
        if (!older.length) break;
        for (const row of older)
          checkPinnedContent(
            content,
            decode<Required<ProgressionContent>>(row),
          );
        before = Number(older[older.length - 1].revision);
      }
    }
    return appendRow(
      tx,
      'editorial_progression_revisions',
      actor,
      { progression_key: progressionKey, revision },
      content,
    );
  }

  /** Append a mapping for exactly one progression revision and period. */
  appendMapping(
    actor: ProgressionEditorialActor,
    input: AppendProgressionMappingInput,
  ): Promise<ProgressionMappingView> {
    return this.run(actor, (tx, principal) =>
      this.writeMapping(tx, principal, input),
    );
  }

  private async writeMapping(
    tx: Executor,
    actor: ProgressionEditorialActor,
    input: AppendProgressionMappingInput,
  ) {
    const selector = mappingSelector({
      progressionKey: input.progressionKey,
      revision: input.revision,
      jurisdiction: input.jurisdiction,
      source: input.source,
      effectivePeriod: input.effectivePeriod,
      editionKey: input.editionKey,
      editionRevision: input.editionRevision,
    });
    const { expectedRevision } = input;
    await this.check(
      tx,
      actor,
      'education.progression.mapping.author',
      selector,
    );
    const row = await readProgression(tx, actor.tenantId, selector);
    if (!row)
      throw new ProgressionEditorialValidationError(
        'Unknown progression revision',
      );
    const progression = decode<Required<ProgressionContent>>(row);
    if (
      selector.editionKey !== undefined &&
      !progression.editions.some(
        (edition) =>
          edition.editionKey === selector.editionKey &&
          edition.editionRevision === selector.editionRevision,
      )
    )
      throw new ProgressionEditorialValidationError(
        'Unknown mapping edition revision',
      );
    const scope = mappingScope(actor.tenantId, String(row.id), selector);
    const head = await readMapping(tx, scope);
    const mappingRevision = nextRevision(
      head ? Number(head.mapping_revision) : null,
      expectedRevision,
    );
    const content = mappingContent(input, progression);
    if (content.reviewStatus === 'reviewed') {
      await this.check(tx, actor, 'education.progression.mapping.review', {
        ...selector,
        mappingRevision,
      });
    }
    const inserted = await appendRow(
      tx,
      'editorial_progression_mappings',
      actor,
      {
        ...scope,
        mapping_revision: mappingRevision,
        review_status: content.reviewStatus,
      },
      content,
    );
    return mappingView(inserted, selector);
  }

  /** Read an exact reviewed mapping. A draft head yields null unless an older reviewed revision is pinned explicitly. */
  getMapping(
    actor: ProgressionEditorialActor,
    input: ProgressionMappingSelector,
  ): Promise<ProgressionMappingView | null> {
    return this.readMappingView(actor, input, false);
  }

  /** Read the mapping head or an explicit revision, including drafts. Requires mapping author authority. */
  getEditorialMapping(
    actor: ProgressionEditorialActor,
    input: ProgressionMappingSelector,
  ): Promise<ProgressionMappingView | null> {
    return this.readMappingView(actor, input, true);
  }

  private readMappingView(
    actor: ProgressionEditorialActor,
    input: ProgressionMappingSelector,
    editorial: boolean,
  ): Promise<ProgressionMappingView | null> {
    return this.run(actor, async (tx, principal) => {
      const selector = mappingSelector(input);
      await this.check(
        tx,
        principal,
        editorial
          ? 'education.progression.mapping.author'
          : 'education.progression.mapping.read',
        selector,
      );
      const progression = await readProgression(
        tx,
        principal.tenantId,
        selector,
      );
      if (!progression) return null;
      const row = await readMapping(
        tx,
        mappingScope(principal.tenantId, String(progression.id), selector),
        selector.mappingRevision,
      );
      return row && (editorial || row.review_status === 'reviewed')
        ? mappingView(row, selector)
        : null;
    });
  }
}
