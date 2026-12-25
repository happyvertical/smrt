/** Resumable local-owner composition. The cookbook service remains the mutation authority. */
import { createHash, randomUUID } from 'node:crypto';
import type { AssistantApprovalView } from '@happyvertical/smrt-chat/assistant-turn';
import { withEmbeddedWriteQueue } from '@happyvertical/smrt-core';
import {
  createCookbookEngine,
  type EngineCatalog,
} from '@happyvertical/smrt-core/cookbook/engine';
import type {
  CookbookToolName,
  CookbookToolResult,
} from '@happyvertical/smrt-core/cookbook/tools';
import type {
  OnboardingAction,
  OnboardingAiDisclosure,
  OnboardingProgress,
  OnboardingState,
  OnboardingTemplate,
} from '@happyvertical/smrt-svelte/onboarding';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { RequestEvent } from '@sveltejs/kit';
import {
  type AppInUse,
  type CompositionSource,
  compositionSourceCurrent,
  createCompositionProposal,
  editCompositionProposal,
  resolveCompositionProposal,
  type StoredComposition,
} from './workbook-composition.js';
import { workbookProposalFits } from './workbook-proposal-inference.js';
import {
  reviseWorkbookComposition,
  type WorkbookRevisionGrant,
  workbookRevisionPayload,
} from './workbook-revision.js';

const TABLE = '_smrt_cookbook_onboarding';
/** Read at the owner's own pace: what they agree to is pinned by its digest. */
const CONSENT_LIFETIME_MS = 24 * 60 * 60_000;
const initial: OnboardingProgress = {
  step: 'welcome',
  completed: false,
  rerunning: false,
  selected: null,
  approvalId: null,
};
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Actor = {
  userId: string;
  tenantId: string;
  permissions?: readonly string[];
};
type Saved = OnboardingProgress & {
  revision: string;
  preview: OnboardingState['preview'];
  signature?: string;
  composition?: StoredComposition;
  /** The finished setup a rerun started from: what Cancel puts back. */
  beforeRerun?: Pick<
    Saved,
    'selected' | 'approvalId' | 'preview' | 'signature' | 'composition'
  >;
};
export async function createCookbookOnboarding(options: {
  db: DatabaseInterface;
  catalog: EngineCatalog;
  compositionIdentity?: string;
  workbookSource?(actor: Actor, uploadId: string): CompositionSource | null;
  /** The app as it is, for a review of a setup that was finished before. */
  appInUse?(actor: Actor): Promise<AppInUse | null>;
  authorize(event: { locals: unknown }): Promise<Actor | null>;
  aiConfigured?(event: RequestEvent): Promise<boolean>;
  workbookRevisionAvailable?(
    actor: Actor,
    event?: RequestEvent,
  ): Promise<boolean>;
  workbookRevisionUnavailableReason?(
    actor: Actor,
  ): Promise<OnboardingState['revisionUnavailableReason'] | null>;
  workbookRevisionGrant?(
    event: RequestEvent,
    actor: Actor,
  ): Promise<WorkbookRevisionGrant | null>;
  invoke(
    actor: Actor,
    name: CookbookToolName,
    args: Record<string, unknown>,
    initialSetup?: boolean,
  ): Promise<CookbookToolResult>;
  approval(actor: Actor, id: string): Promise<AssistantApprovalView | null>;
}) {
  const { db } = options;
  const reviewSignature = (
    id: string,
    diff: unknown,
    stored?: StoredComposition,
  ) =>
    hash({
      id,
      diff,
      compositionIdentity: options.compositionIdentity,
      proposalIdentity:
        stored && resolveCompositionProposal(options.catalog, stored)?.identity,
    });
  // The local runtime holds a single writer lease. Reserve each owner's
  // transition before calling the cookbook service, whose durable mutation
  // and approval run in their own transaction.
  const pendingTransitions = new Set<string>();
  // Receipts are deliberately process-local and contain no request text.
  // Restarting requires a fresh review, including after a failed attempt.
  const aiReceipts = new Map<
    string,
    { id: string; digest: string; expiresAt: number }
  >();
  const sourceFor = (actor: Actor, stored: StoredComposition) =>
    stored.proposal.uploadId
      ? (options.workbookSource?.(actor, stored.proposal.uploadId) ?? null)
      : null;
  const sourceCurrent = (actor: Actor, stored: StoredComposition) =>
    compositionSourceCurrent(
      stored,
      options.compositionIdentity,
      sourceFor(actor, stored),
    );
  await db.query(
    `CREATE TABLE IF NOT EXISTS ${TABLE} (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, revision TEXT NOT NULL, state TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id))`,
  );
  async function readPersisted(actor: Actor, executor: DatabaseInterface) {
    const row = (
      await executor.query(
        `SELECT revision, state FROM ${TABLE} WHERE tenant_id = ? AND user_id = ?`,
        actor.tenantId,
        actor.userId,
      )
    ).rows[0];
    return row
      ? {
          ...(JSON.parse(String(row.state)) as Saved),
          revision: String(row.revision),
        }
      : null;
  }
  async function read(actor: Actor): Promise<Saved> {
    const existing = await readPersisted(actor, db);
    if (existing) return existing;
    // Share the local write queue with workbook apply and later setup revisions.
    await withEmbeddedWriteQueue(db, true, () =>
      db.query(
        `INSERT INTO ${TABLE} (tenant_id, user_id, revision, state) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        actor.tenantId,
        actor.userId,
        randomUUID(),
        JSON.stringify({ ...initial, preview: null }),
      ),
    );
    const row = await readPersisted(actor, db);
    if (!row) throw new Error('Onboarding unavailable');
    return row;
  }
  async function save(
    actor: Actor,
    before: Saved,
    after: Saved,
    verify?: () => Promise<unknown>,
  ) {
    const revision = randomUUID();
    const result = await withEmbeddedWriteQueue(db, true, async () => {
      if (verify && !(await verify())) return null;
      return db.query(
        `UPDATE ${TABLE} SET revision = ?, state = ? WHERE tenant_id = ? AND user_id = ? AND revision = ? RETURNING revision`,
        revision,
        JSON.stringify(after),
        actor.tenantId,
        actor.userId,
        before.revision,
      );
    });
    if (!result)
      throw Object.assign(new Error('Revision changed'), {
        code: 'revision_changed',
      });
    if (result.rows.length !== 1) throw new Error('Onboarding changed');
    return { ...after, revision };
  }
  const lists = (document: Cookbook) =>
    createCookbookEngine({ catalog: options.catalog, cookbook: document })
      .snapshot()
      .sections.filter((s) => !s.hidden)
      .flatMap((s) => s.items.filter((i) => !i.hidden).map((i) => i.label));
  async function project(
    actor: Actor,
    saved: Saved,
    event?: RequestEvent,
  ): Promise<OnboardingState> {
    const approval = saved.approvalId
      ? await options.approval(actor, saved.approvalId)
      : null;
    if (approval?.status === 'succeeded' && saved.step !== 'done') {
      saved = await save(actor, saved, {
        ...saved,
        completed: true,
        rerunning: false,
        step: 'done',
        preview: null,
        beforeRerun: undefined,
      });
    }
    // A host without workbook capability must resume ordinary template setup.
    // Keep any already-issued approval visible until it settles.
    if (
      !options.workbookSource &&
      saved.step === 'template' &&
      saved.composition &&
      (!saved.approvalId ||
        (approval && ['denied', 'failed', 'expired'].includes(approval.status)))
    ) {
      saved = await save(actor, saved, {
        ...saved,
        composition: undefined,
        selected: null,
        approvalId: null,
        preview: null,
        signature: undefined,
      });
    }
    let templates: OnboardingTemplate[] = [];
    if (saved.step === 'template' && !saved.composition) {
      try {
        templates = (await options.invoke(actor, 'cookbook.listTemplates', {}))
          .templates as OnboardingTemplate[];
      } catch (error) {
        if (
          !error ||
          typeof error !== 'object' ||
          !('code' in error) ||
          error.code !== 'forbidden'
        )
          throw error;
      }
    }
    const revisionAvailable =
      saved.step === 'template' && saved.composition
        ? await options.workbookRevisionAvailable?.(actor, event)
        : undefined;
    const revisionUnavailableReason =
      revisionAvailable === false
        ? await options.workbookRevisionUnavailableReason?.(actor)
        : undefined;
    return {
      step: saved.step,
      completed: saved.completed,
      rerunning: saved.rerunning,
      selected: saved.selected,
      approvalId: saved.approvalId,
      revision: saved.revision,
      preview: saved.preview,
      approval: saved.approvalId ? approval : null,
      templates,
      ...(revisionAvailable !== undefined ? { revisionAvailable } : {}),
      ...(revisionUnavailableReason ? { revisionUnavailableReason } : {}),
      proposal: saved.composition
        ? {
            ...saved.composition.proposal,
            sourceAvailable: sourceCurrent(actor, saved.composition),
          }
        : null,
    };
  }
  const json = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
  async function handle(event: RequestEvent) {
    const actor = await options.authorize(event);
    if (!actor) return json({ code: 'not_allowed' }, 403);
    if (!['GET', 'POST'].includes(event.request.method))
      return json({ code: 'method_not_allowed' }, 405);
    let transitionKey: string | undefined;
    try {
      if (event.request.method === 'GET')
        return json(await project(actor, await read(actor), event));
      if (event.request.headers.get('origin') !== event.url.origin)
        return json({ code: 'invalid_origin' }, 403);
      if (
        event.request.headers.get('content-type')?.split(';')[0].trim() !==
        'application/json'
      )
        return json({ code: 'invalid_request' }, 415);
      const reader = event.request.body?.getReader();
      if (!reader) return json({ code: 'invalid_request' }, 400);
      let raw = '';
      let size = 0;
      try {
        const decoder = new TextDecoder();
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 65_536) {
            await reader.cancel();
            return json({ code: 'body_too_large' }, 413);
          }
          raw += decoder.decode(chunk.value, { stream: true });
        }
        raw += decoder.decode();
      } finally {
        reader.releaseLock();
      }
      let body: OnboardingAction & { revision: string };
      try {
        body = JSON.parse(raw);
      } catch {
        return size > 4096
          ? json({ code: 'body_too_large' }, 413)
          : json({ code: 'invalid_request' }, 400);
      }
      if (
        !body ||
        Array.isArray(body) ||
        typeof body !== 'object' ||
        typeof body.action !== 'string' ||
        typeof body.revision !== 'string'
      )
        return json({ code: 'invalid_request' }, 400);
      if (
        size > 4096 &&
        !['edit', 'prepare_ai', 'confirm_ai'].includes(body.action)
      )
        return json({ code: 'body_too_large' }, 413);
      const allowed = [
        'action',
        'revision',
        ...(body.action === 'preview'
          ? ['id']
          : body.action === 'propose'
            ? ['uploadId']
            : body.action === 'edit'
              ? ['recipeIds', 'mappingHints']
              : body.action === 'prepare_ai'
                ? ['operation', 'note']
                : body.action === 'confirm_ai'
                  ? ['operation', 'note', 'consentId']
                  : body.action === 'cancel_ai'
                    ? ['consentId']
                    : []),
      ];
      if (Object.keys(body).some((key) => !allowed.includes(key)))
        return json({ code: 'invalid_request' }, 400);
      const key = JSON.stringify([actor.tenantId, actor.userId]);
      if (pendingTransitions.has(key)) return json({ code: 'conflict' }, 409);
      pendingTransitions.add(key);
      transitionKey = key;
      const saved = await read(actor);
      const held = saved.approvalId
        ? await options.approval(actor, saved.approvalId)
        : null;
      const unsettled =
        !!saved.approvalId &&
        (!held || ['pending', 'approved', 'executing'].includes(held.status));
      if (body.revision !== saved.revision)
        return json({ code: 'conflict' }, 409);
      if (held?.status === 'succeeded' && saved.step !== 'done') {
        await project(actor, saved, event);
        return json({ code: 'conflict' }, 409);
      }
      if (
        [
          'propose',
          'blank',
          'edit',
          'prepare_ai',
          'confirm_ai',
          'cancel_ai',
        ].includes(body.action) &&
        !options.workbookSource
      )
        return json({ code: 'workbook_unavailable' }, 404);
      const next = { ...saved };
      let verifyBeforeSave: (() => Promise<unknown>) | undefined;
      switch (body.action) {
        case 'propose':
        case 'blank': {
          if (
            unsettled ||
            saved.step !== 'template' ||
            (saved.completed && !saved.rerunning)
          )
            return json({ code: 'invalid_step' }, 409);
          const uploadId = body.action === 'propose' ? body.uploadId : null;
          if (
            body.action === 'propose' &&
            (typeof uploadId !== 'string' || !/^[\w-]{1,128}$/.test(uploadId))
          )
            return json({ code: 'invalid_request' }, 400);
          const source = uploadId
            ? (options.workbookSource?.(actor, uploadId) ?? null)
            : null;
          if (uploadId && !source)
            return json({ code: 'source_unavailable' }, 409);
          const composition = createCompositionProposal(
            options.catalog,
            options.compositionIdentity,
            uploadId,
            source,
            saved.rerunning ? await options.appInUse?.(actor) : null,
          );
          if (!composition) return json({ code: 'invalid_proposal' }, 409);
          Object.assign(next, {
            step: 'template',
            composition,
            selected: composition.proposal.id,
            preview: null,
            signature: undefined,
            approvalId: null,
          });
          break;
        }
        case 'cancel_ai': {
          if (aiReceipts.get(key)?.id === body.consentId)
            aiReceipts.delete(key);
          return json(await project(actor, saved, event));
        }
        case 'prepare_ai':
        case 'confirm_ai': {
          const receipt = aiReceipts.get(key);
          if (
            body.action === 'confirm_ai' &&
            (!receipt ||
              receipt.id !== body.consentId ||
              receipt.expiresAt <= Date.now())
          )
            return json({ code: 'revision_consent_required' }, 409);
          // Consume before validating or contacting a provider. Retrying a
          // failed or interrupted request always requires a fresh receipt.
          aiReceipts.delete(key);
          const grant = options.workbookRevisionGrant;
          if (!grant) return json({ code: 'revision_unavailable' }, 409);
          if (saved.step !== 'template' || unsettled || !saved.composition)
            return json({ code: 'invalid_step' }, 409);
          const { operation } = body;
          const stored = saved.composition;
          if (
            (operation !== 'interpret' && operation !== 'revise') ||
            (operation === 'interpret' &&
              (!stored.proposal.uploadId || body.note !== undefined)) ||
            (operation === 'revise' &&
              (typeof body.note !== 'string' ||
                !body.note.trim() ||
                body.note.length > 2000))
          )
            return json({ code: 'invalid_request' }, 400);
          if (!sourceCurrent(actor, stored))
            return json({ code: 'source_unavailable' }, 409);
          const note = body.note?.trim();
          const source = sourceFor(actor, stored);
          const messages = workbookRevisionPayload({ stored, source, note });
          if (!messages) return json({ code: 'revision_unsupported' }, 409);
          const messageDigest = hash(messages);
          const binding = (current: WorkbookRevisionGrant) =>
            hash({
              actor: key,
              operation,
              proposalRevision: saved.revision,
              proposalId: stored.proposal.id,
              source: stored.proposal.sourceDigest,
              uploadId: stored.proposal.uploadId,
              messageDigest,
              grant: current.revision,
              destination: current.destination,
              format: current.format,
              maxInputBytes: current.maxInputBytes,
              maxOutputTokens: current.maxOutputTokens,
            });
          const liveGrant = async () => {
            if ((await readPersisted(actor, db))?.revision !== saved.revision)
              return null;
            const current = await grant(event, actor);
            const liveSource = sourceFor(actor, stored);
            if (
              !current?.destination ||
              event.request.signal.aborted ||
              !compositionSourceCurrent(
                stored,
                options.compositionIdentity,
                liveSource,
              ) ||
              hash(
                workbookRevisionPayload({ stored, source: liveSource, note }),
              ) !== messageDigest
            )
              return null;
            return current;
          };
          if (body.action === 'prepare_ai') {
            const now = Date.now();
            for (const [owner, receipt] of aiReceipts) {
              if (receipt.expiresAt <= now) aiReceipts.delete(owner);
            }
            if (aiReceipts.size >= 128)
              return json({ code: 'revision_unavailable' }, 409);
            const current = await liveGrant();
            if (!current?.destination)
              return json({ code: 'revision_unavailable' }, 409);
            if (!workbookProposalFits(messages, current))
              return json({ code: 'revision_unsupported' }, 409);
            const consentId = randomUUID();
            aiReceipts.set(key, {
              id: consentId,
              digest: binding(current),
              expiresAt: now + CONSENT_LIFETIME_MS,
            });
            const aiDisclosure: OnboardingAiDisclosure = {
              consentId,
              operation,
              destination: current.destination,
              messages,
            };
            return json({
              ...(await project(actor, saved, event)),
              aiDisclosure,
            });
          }
          const authorize = async () => {
            const current = await liveGrant();
            return current &&
              receipt &&
              receipt.expiresAt > Date.now() &&
              binding(current) === receipt.digest
              ? current
              : null;
          };
          const result = await reviseWorkbookComposition({
            catalog: options.catalog,
            stored,
            source,
            note,
            authorize,
            signal: event.request.signal,
          });
          if (result.status !== 'revised')
            return json(
              { code: `revision_${result.status}` },
              result.status === 'invalid' ? 400 : 409,
            );
          verifyBeforeSave = authorize;
          Object.assign(next, {
            composition: result.composition,
            selected: result.composition.proposal.id,
            preview: null,
            signature: undefined,
            approvalId: null,
          });
          break;
        }
        case 'edit': {
          if (saved.step !== 'template' || unsettled || !saved.composition)
            return json({ code: 'invalid_step' }, 409);
          if (!sourceCurrent(actor, saved.composition))
            return json({ code: 'source_unavailable' }, 409);
          const composition = editCompositionProposal(
            options.catalog,
            saved.composition,
            sourceFor(actor, saved.composition),
            body.recipeIds,
            body.mappingHints,
          );
          if (!composition) return json({ code: 'invalid_proposal' }, 400);
          Object.assign(next, {
            composition,
            selected: composition.proposal.id,
            preview: null,
            signature: undefined,
            approvalId: null,
          });
          break;
        }
        case 'welcome':
          if (saved.step !== 'welcome' || (saved.completed && !saved.rerunning))
            return json({ code: 'invalid_step' }, 409);
          next.step = 'ai';
          break;
        case 'continue':
        case 'skip':
          if (saved.step !== 'ai') return json({ code: 'invalid_step' }, 409);
          if (
            body.action === 'continue' &&
            options.aiConfigured &&
            !(await options.aiConfigured(event))
          )
            return json({ code: 'engine_not_ready' }, 409);
          next.step = 'template';
          break;
        case 'back':
          if (unsettled || !['ai', 'template'].includes(saved.step))
            return json({ code: 'invalid_step' }, 409);
          // A proposal goes back to the start options first. A rerun walks the
          // same steps as first-run setup; the saved AI and look stay as is.
          if (options.workbookSource && saved.composition)
            next.step = 'template';
          else next.step = saved.step === 'ai' ? 'welcome' : 'ai';
          next.preview = null;
          next.signature = undefined;
          next.selected = null;
          next.approvalId = null;
          next.composition = undefined;
          break;
        case 'restart':
          if (!saved.completed || saved.rerunning)
            return json({ code: 'invalid_step' }, 409);
          Object.assign(next, {
            step: 'template',
            rerunning: true,
            selected: null,
            preview: null,
            signature: undefined,
            approvalId: null,
            composition: undefined,
            beforeRerun: {
              selected: saved.selected,
              approvalId: saved.approvalId,
              preview: saved.preview,
              signature: saved.signature,
              composition: saved.composition,
            },
          });
          break;
        case 'cancel':
          if (!saved.rerunning || unsettled)
            return json({ code: 'invalid_step' }, 409);
          Object.assign(next, {
            step: 'done',
            rerunning: false,
            selected: null,
            preview: null,
            signature: undefined,
            approvalId: null,
            composition: undefined,
            ...saved.beforeRerun,
            beforeRerun: undefined,
          });
          break;
        case 'preview': {
          if (
            saved.step !== 'template' ||
            unsettled ||
            typeof body.id !== 'string'
          )
            return json({ code: 'invalid_step' }, 409);
          if (
            saved.composition &&
            (!options.workbookSource ||
              body.id !== saved.composition.proposal.id ||
              !sourceCurrent(actor, saved.composition))
          )
            return json({ code: 'source_unavailable' }, 409);
          const preview = await options.invoke(actor, 'cookbook.apply', {
            id: body.id,
          });
          const diff = preview.diff as { before: Cookbook; after: Cookbook };
          next.selected = body.id;
          next.approvalId = null;
          next.preview = {
            id: body.id,
            previewToken: String(preview.previewToken),
            revision: Number(preview.revision),
            before: lists(diff.before),
            after: lists(diff.after),
          };
          next.signature = reviewSignature(body.id, diff, saved.composition);
          break;
        }
        case 'apply': {
          if (saved.step !== 'template' || !saved.preview || saved.approvalId)
            return json({ code: 'invalid_step' }, 409);
          if (
            saved.composition &&
            (!options.workbookSource ||
              !sourceCurrent(actor, saved.composition))
          )
            return json({ code: 'source_unavailable' }, 409);
          // Refresh process-local preview receipts after a restart, but only for exactly the reviewed diff/revision.
          const preview = await options.invoke(actor, 'cookbook.apply', {
            id: saved.preview.id,
          });
          if (
            reviewSignature(
              saved.preview.id,
              preview.diff,
              saved.composition,
            ) !== saved.signature ||
            preview.revision !== saved.preview.revision
          )
            return json({ code: 'preview_changed' }, 409);
          const result = await options.invoke(
            actor,
            'cookbook.apply',
            {
              id: saved.preview.id,
              apply: true,
              expectedRevision: preview.revision,
              previewToken: preview.previewToken,
            },
            !saved.completed && !saved.rerunning,
          );
          if (result.status === 'approval_required')
            next.approvalId = String(result.approvalId);
          else if (result.status === 'ok')
            Object.assign(next, {
              step: 'done',
              completed: true,
              rerunning: false,
              preview: null,
              beforeRerun: undefined,
            });
          else throw new Error('Unexpected application result');
          break;
        }
        default:
          return json({ code: 'invalid_request' }, 400);
      }
      return json(
        await project(
          actor,
          await save(actor, saved, next, verifyBeforeSave),
          event,
        ),
      );
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'forbidden'
      )
        return json({ code: 'not_allowed' }, 403);
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'revision_changed'
      )
        return json({ code: 'revision_changed' }, 409);
      return json({ code: 'onboarding_failed' }, 503);
    } finally {
      if (transitionKey) pendingTransitions.delete(transitionKey);
    }
  }
  return {
    handle,
    async resolveProposal(actor: Actor, id: string) {
      const saved = await readPersisted(actor, db);
      const stored = saved?.composition;
      if (
        saved?.step !== 'template' ||
        !stored ||
        stored.proposal.id !== id ||
        !sourceCurrent(actor, stored)
      )
        return null;
      return resolveCompositionProposal(options.catalog, stored);
    },
    async isFinished(actor: Actor, executor: DatabaseInterface) {
      const state = await readPersisted(actor, executor);
      return (
        state?.completed === true &&
        state.rerunning === false &&
        state.step === 'done'
      );
    },
    async load(event: RequestEvent) {
      const actor = await options.authorize(event);
      return actor ? project(actor, await read(actor), event) : null;
    },
  };
}
