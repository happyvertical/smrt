import { createHash, randomUUID } from 'node:crypto';
import { createLogger } from '@happyvertical/logger';
import { parseExternalProjectRef } from '@happyvertical/smrt-attention';
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  assertTenantReadAllowed,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import { ProjectGovernanceEventCollection } from '../collections/ProjectGovernanceEvents.js';
import { ProjectQuestionEffectCollection } from '../collections/ProjectQuestionEffects.js';
import { ProjectQuestionCollection } from '../collections/ProjectQuestions.js';
import { ProjectWaitingItemCollection } from '../collections/ProjectWaitingItems.js';
import type { ProjectGovernanceEvent } from '../models/ProjectGovernanceEvent.js';
import type { ProjectQuestion } from '../models/ProjectQuestion.js';
import type { ProjectQuestionEffect } from '../models/ProjectQuestionEffect.js';
import type { ProjectWaitingItem } from '../models/ProjectWaitingItem.js';
import {
  parseQuestionOptions,
  serializeQuestionOptions,
} from '../models/project-governance-validation.js';
import {
  PROJECT_QUESTION_OTHER_OPTION_ID,
  type ProjectGovernanceActor,
  type ProjectGovernanceOwner,
  type ProjectGovernanceVisibility,
  type ProjectQuestionMedia,
  type ProjectQuestionOption,
} from '../project-governance-types.js';
import {
  ProjectGovernanceAuthorizationError,
  ProjectGovernanceConflictError,
  ProjectGovernanceService,
} from '../services/project-governance-service.js';
import { resolveProjectQuestionMedia } from './media.js';
import type {
  ProjectQuestionAnswerCommand,
  ProjectQuestionAskInput,
  ProjectQuestionAttempt,
  ProjectQuestionAuthorizationRequest,
  ProjectQuestionContext,
  ProjectQuestionEffectState,
  ProjectQuestionHistoryEntry,
  ProjectQuestionListInput,
  ProjectQuestionListScope,
  ProjectQuestionRecord,
  ProjectQuestionSubject,
  ProjectQuestionsServiceOptions,
  ProjectQuestionTarget,
} from './types.js';
import {
  PROJECT_WAITING_URGENCIES,
  type ProjectWaitingDetails,
  parseProjectWaitingDetails,
} from './waiting-details.js';

const QUESTION_TYPE = '@happyvertical/smrt-projects:ProjectQuestion';
const DEFAULT_LEASE_MS = 5 * 60_000;
const VISIBILITIES: readonly ProjectGovernanceVisibility[] = [
  'internal',
  'client',
];
const logger = createLogger({ level: 'info' });
type Database = ProjectQuestionCollection['db'];

/** A question that does not exist in the caller's tenant. */
export class ProjectQuestionNotFoundError extends Error {
  constructor(message = 'Project question not found.') {
    super(message);
    this.name = 'ProjectQuestionNotFoundError';
  }
}

export type ProjectQuestionErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid';

/** Map a service error to a surface status; undefined for unexpected errors. */
export function projectQuestionErrorCode(
  error: unknown,
): ProjectQuestionErrorCode | undefined {
  if (error instanceof ProjectGovernanceAuthorizationError) return 'forbidden';
  if (error instanceof ProjectQuestionNotFoundError) return 'not_found';
  if (error instanceof ProjectGovernanceConflictError) return 'conflict';
  if (error instanceof TypeError) return 'invalid';
  return undefined;
}

interface Collections {
  questions: ProjectQuestionCollection;
  events: ProjectGovernanceEventCollection;
  waiting: ProjectWaitingItemCollection;
  effects: ProjectQuestionEffectCollection;
}

/**
 * Questions and the waiting list across every target of one tenant. Every
 * operation takes a trusted context, asks the host's authorizer, and returns
 * plain records, so REST, MCP, CLI and UI adapters stay thin.
 */
export class ProjectQuestionsService {
  private constructor(
    private readonly db: Database,
    private readonly collections: Collections,
    private readonly governance: ProjectGovernanceService,
    private readonly options: ProjectQuestionsServiceOptions,
  ) {}

  static async create(
    classOptions: SmrtClassOptions,
    options: ProjectQuestionsServiceOptions = {},
  ): Promise<ProjectQuestionsService> {
    const questions = await ProjectQuestionCollection.create(classOptions);
    return new ProjectQuestionsService(
      questions.db,
      {
        questions,
        events: await ProjectGovernanceEventCollection.create(classOptions),
        waiting: await ProjectWaitingItemCollection.create(classOptions),
        effects: await ProjectQuestionEffectCollection.create(classOptions),
      },
      await ProjectGovernanceService.create(classOptions),
      options,
    );
  }

  async ask(
    context: ProjectQuestionContext,
    input: ProjectQuestionAskInput,
  ): Promise<{ question: ProjectQuestionRecord; replay: boolean }> {
    this.enter(context);
    const requestKey = parseRequestKey(input.requestKey);
    return this.askWithIdentity(context, input, requestKey);
  }

  /** Raise once for an automated cause and attempt, even across retries. */
  async askForAttempt(
    context: ProjectQuestionContext,
    input: Omit<ProjectQuestionAskInput, 'requestKey'> & ProjectQuestionAttempt,
  ): Promise<{ question: ProjectQuestionRecord; replay: boolean }> {
    this.enter(context);
    requireAutomation(context);
    const cause = parseAttemptPart(input.cause, 'cause');
    const attempt = parseAttemptPart(input.attempt, 'attempt');
    return this.askWithIdentity(context, input, { cause, attempt });
  }

  private async askWithIdentity(
    context: ProjectQuestionContext,
    input: ProjectQuestionAskInput,
    identity?: string | ProjectQuestionAttempt,
  ): Promise<{ question: ProjectQuestionRecord; replay: boolean }> {
    const target = requireTarget(input.target);
    const owner = input.owner ?? null;
    const visibility = input.visibility ?? 'internal';
    if (!VISIBILITIES.includes(visibility))
      throw new TypeError('Invalid project governance visibility.');
    const waiting =
      input.waiting === undefined
        ? null
        : parseProjectWaitingDetails(input.waiting);
    const externalProjectRef =
      input.externalProjectRef === undefined
        ? undefined
        : Object.freeze(parseExternalProjectRef(input.externalProjectRef));
    await this.require({
      ...context,
      action: 'ask',
      target,
      owner,
      visibility,
      waiting: waiting !== null,
      spend: waiting?.spend ?? null,
      ...(externalProjectRef && { externalProjectRef }),
    });
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt) throw new TypeError('Project question prompt is required.');

    const scope = [context.tenantId, target.type, target.id];
    const id =
      typeof identity === 'string'
        ? derivedId('smrt-projects.question', ...scope, identity)
        : identity
          ? derivedId(
              'smrt-projects.question-attempt',
              JSON.stringify([...scope, identity.cause, identity.attempt]),
            )
          : undefined;
    const replayed = async () => {
      if (!id) return null;
      const existing = await this.find(context.tenantId, id);
      if (!existing) return null;
      const question = await this.record(existing);
      await this.require({
        ...context,
        action: 'read',
        question: subjectOf(question),
      });
      if (
        question.prompt !== prompt ||
        JSON.stringify(question.externalProjectRef) !==
          JSON.stringify(externalProjectRef)
      )
        throw new ProjectGovernanceConflictError(
          'Request key was already used for a different question.',
        );
      return { question, replay: true };
    };
    const earlier = await replayed();
    if (earlier) return earlier;

    const options = await this.askOptions(context, input, waiting);
    let created: ProjectQuestion;
    try {
      created = await this.governance.createQuestion(
        {
          tenantId: context.tenantId,
          projectType: target.type,
          projectId: target.id,
          prompt,
          externalProjectRef,
          options,
          owner,
          visibility,
          contextReferences: input.contextReferences,
          actor: managing(context),
        },
        {
          id,
          mediaVerified: true,
          within: waiting
            ? async (db, question) => {
                const items = await ProjectWaitingItemCollection.create({ db });
                await withTenant({ tenantId: context.tenantId }, async () => {
                  const item = await items.create({
                    tenantId: context.tenantId,
                    questionId: question.id as string,
                    urgency: waiting.urgency,
                    raisedByType: context.actor.type,
                    raisedById: context.actor.id,
                    brief: waiting.brief,
                    link: waiting.link,
                    recommendation: waiting.recommendation,
                    spendAmountMinor: waiting.spend?.amountMinor ?? null,
                    spendCurrency: waiting.spend?.currency ?? '',
                    spendCadence: waiting.spend
                      ? waiting.spend.recurring
                        ? 'recurring'
                        : 'one_time'
                      : '',
                    spendUnblocks: waiting.spend?.unblocks ?? '',
                  });
                  await item.save();
                });
              }
            : undefined,
        },
      );
    } catch (error) {
      // A concurrent ask with the same key won the insert.
      const raced = await replayed();
      if (raced) return raced;
      throw error;
    }
    return { question: await this.record(created), replay: false };
  }

  async get(
    context: ProjectQuestionContext,
    questionId: string,
  ): Promise<ProjectQuestionRecord> {
    this.enter(context);
    const question = await this.load(context, questionId);
    await this.require({
      ...context,
      action: 'read',
      question: await this.subject(question),
    });
    return this.record(question);
  }

  /** Across every target the scope allows: most urgent, then oldest first. */
  async list(
    context: ProjectQuestionContext,
    input: ProjectQuestionListInput = {},
  ): Promise<{ items: ProjectQuestionRecord[]; total: number }> {
    this.enter(context);
    const filter = await this.filter(context, input);
    if (!filter) return { items: [], total: 0 };
    const limit = clamp(input.limit, 50, 1, 200);
    const offset = clamp(input.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const order = PROJECT_WAITING_URGENCIES.map(
      (urgency, index) => `WHEN '${urgency}' THEN ${index}`,
    ).join(' ');
    const normal = PROJECT_WAITING_URGENCIES.indexOf('normal');
    const { ids, total } = await withTenant(
      { tenantId: context.tenantId },
      async () => {
        const page = await this.db.query(
          `SELECT q.id AS id ${filter.from} ORDER BY CASE w.urgency ${order} ELSE ${normal} END, q.created_at, q.id LIMIT ${limit} OFFSET ${offset}`,
          ...filter.params,
        );
        const count = await this.db.query(
          `SELECT COUNT(*) AS total ${filter.from}`,
          ...filter.params,
        );
        return {
          ids: page.rows.map((row) => String((row as { id: unknown }).id)),
          total: Number((count.rows[0] as { total?: unknown })?.total ?? 0),
        };
      },
    );
    const questions = ids.length
      ? await withTenant({ tenantId: context.tenantId }, () =>
          this.collections.questions.list({
            where: { tenantId: context.tenantId, 'id in': ids },
            limit: ids.length,
          }),
        )
      : [];
    const byId = new Map(questions.map((entry) => [String(entry.id), entry]));
    const ordered = ids.flatMap((id) => byId.get(id) ?? []);
    return { items: await this.records(context.tenantId, ordered), total };
  }

  /** Pending counts for badges, under the same scope as {@link list}. */
  async count(
    context: ProjectQuestionContext,
    input: Pick<ProjectQuestionListInput, 'target' | 'owner'> = {},
  ): Promise<{ questions: number; waiting: number }> {
    this.enter(context);
    const filter = await this.filter(context, {
      target: input.target,
      owner: input.owner,
    });
    if (!filter) return { questions: 0, waiting: 0 };
    const result = await withTenant({ tenantId: context.tenantId }, () =>
      this.db.query(
        `SELECT COUNT(*) AS questions, COUNT(w.question_id) AS waiting ${filter.from}`,
        ...filter.params,
      ),
    );
    const row = result.rows[0] as { questions?: unknown; waiting?: unknown };
    return {
      questions: Number(row?.questions ?? 0),
      waiting: Number(row?.waiting ?? 0),
    };
  }

  /**
   * Answer once. `replay` is true when the request key was already applied; a
   * replay returns the stored effect state and never runs the effect.
   */
  async answer(
    context: ProjectQuestionContext,
    input: ProjectQuestionAnswerCommand,
  ): Promise<{ question: ProjectQuestionRecord; replay: boolean }> {
    this.enter(context);
    const question = await this.load(context, input.questionId);
    const before = await this.record(question);
    const selectedOptionId = input.selectedOptionId || undefined;
    await this.require({
      ...context,
      action: 'answer',
      question: subjectOf(before),
      selectedOptionId,
    });
    requireSeenRevision(question, input.expectedRevision);
    const option = selectedOptionId
      ? question.getOptions().find((entry) => entry.id === selectedOptionId)
      : undefined;
    if (selectedOptionId && !option)
      throw new TypeError('Project question answer must match an option id.');
    const typed = typeof input.answer === 'string' ? input.answer.trim() : '';
    const other = selectedOptionId === PROJECT_QUESTION_OTHER_OPTION_ID;
    if (other && !typed)
      throw new TypeError('"Other" needs the answer in your own words.');

    // Media the answer carries: the caller's asset, else the option's.
    const assetId = input.mediaAssetId?.trim() || option?.media?.assetId;
    let media: ProjectQuestionMedia | undefined;
    if (assetId) {
      media = await resolveProjectQuestionMedia(this.options.resolveAsset, {
        tenantId: context.tenantId,
        assetId,
        actor: context.actor,
        label: input.mediaAssetId ? undefined : option?.media?.label,
      });
      const shown = option?.media;
      if (
        shown &&
        shown.assetId === media.assetId &&
        shown.revision &&
        shown.revision !== media.revision
      )
        throw new ProjectGovernanceConflictError(
          'The media on this option has changed. Reload before answering.',
        );
    }
    const answer =
      typed || option?.label || media?.fileName || media?.assetId || '';

    let effectId = '';
    const { question: answered, replay } =
      await this.governance.answerQuestionWithOutcome(
        {
          ...scopeOf(question),
          questionId: input.questionId,
          answer,
          selectedOptionId,
          note: input.note,
          idempotencyKey: parseRequestKey(input.requestKey),
          expectedRevision: input.expectedRevision,
          actor: managing(context),
        },
        {
          answerMedia: media,
          within:
            this.options.onAnswer && selectedOptionId && !other
              ? async (db, current) => {
                  const effects = await ProjectQuestionEffectCollection.create({
                    db,
                  });
                  await withTenant({ tenantId: context.tenantId }, async () => {
                    const effect = await effects.create({
                      tenantId: context.tenantId,
                      questionId: input.questionId,
                      answerRevision: current.revision,
                      selectedOptionId,
                      answer,
                      answeredByType: context.actor.type,
                      answeredById: context.actor.id,
                    });
                    await effect.save();
                    effectId = effect.id as string;
                  });
                }
              : undefined,
        },
      );
    if (!replay && effectId) {
      // The answer is committed: a failure to run or record the effect must
      // not read as a failed answer. The effect stays retryable.
      try {
        await this.runEffect(context, input.questionId, effectId);
      } catch (error) {
        logger.error('Project question effect could not be run or recorded', {
          effectId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    try {
      return { question: await this.record(answered), replay };
    } catch (error) {
      logger.error('Committed project question answer could not be reread', {
        questionId: input.questionId,
        error: error instanceof Error ? error.message : String(error),
      });
      let effect: ProjectQuestionEffectState | null | undefined;
      try {
        effect = await this.effectForAnswer(answered);
      } catch (readError) {
        logger.error('Project question answer effect could not be reread', {
          questionId: input.questionId,
          error:
            readError instanceof Error ? readError.message : String(readError),
        });
      }
      return {
        replay,
        question: {
          ...before,
          status: answered.status,
          revision: Number(answered.revision),
          selectedOptionId: answered.selectedOptionId,
          answer: answered.answer,
          answerMedia: answered.getAnswerMedia(),
          answeredAt: iso(answered.answeredAt),
          // Undefined means the effect could not be confirmed; JSON omits it.
          effect,
        },
      };
    }
  }

  /** Run a failed or never-finished effect again, on explicit request. */
  async retryEffect(
    context: ProjectQuestionContext,
    input: { questionId: string },
  ): Promise<ProjectQuestionRecord> {
    this.enter(context);
    const question = await this.load(context, input.questionId);
    const effect = await this.currentEffect(question);
    await this.require({
      ...context,
      action: 'retry-effect',
      question: await this.subject(question),
      selectedOptionId: effect?.selectedOptionId,
    });
    if (!this.options.onAnswer)
      throw new TypeError('This host has no answer effect to run.');
    if (!effect || (effect.status !== 'failed' && effect.status !== 'pending'))
      throw new ProjectGovernanceConflictError('There is no effect to retry.');
    if (!(await this.runEffect(context, input.questionId, effect.id as string)))
      throw new ProjectGovernanceConflictError(
        'The effect is already running or no longer applies.',
      );
    return this.record(await this.load(context, input.questionId));
  }

  async dismiss(
    context: ProjectQuestionContext,
    input: { questionId: string; expectedRevision: number; note: string },
  ): Promise<ProjectQuestionRecord> {
    this.enter(context);
    const question = await this.load(context, input.questionId);
    await this.require({
      ...context,
      action: 'dismiss',
      question: await this.subject(question),
    });
    requireSeenRevision(question, input.expectedRevision);
    if (typeof input.note !== 'string')
      throw new TypeError('A note is required.');
    return this.record(
      await this.governance.dismissQuestion({
        ...scopeOf(question),
        questionId: input.questionId,
        expectedRevision: input.expectedRevision,
        note: input.note,
        actor: managing(context),
      }),
    );
  }

  /** Retire a pending question when an automated cause no longer blocks. */
  async supersede(
    context: ProjectQuestionContext,
    {
      questionId,
      expectedRevision,
    }: { questionId: string; expectedRevision: number },
  ): Promise<ProjectQuestionRecord> {
    this.enter(context);
    requireAutomation(context);
    const authorize = async (question: ProjectQuestion) => {
      await this.require({
        ...context,
        action: 'supersede',
        question: await this.subject(question),
      });
    };
    const isReplay = (question: ProjectQuestion) =>
      question.status === 'superseded' &&
      Number(question.revision) === expectedRevision + 1;
    const question = await this.load(context, questionId);
    await authorize(question);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
      throw new TypeError('Expected revision must be a positive integer.');
    if (isReplay(question)) return this.record(question);
    if (Number(question.revision) !== expectedRevision)
      throw new ProjectGovernanceConflictError();
    if (question.status !== 'open' && question.status !== 'deferred')
      throw new ProjectGovernanceConflictError(
        'Automation can only supersede pending project questions.',
      );
    try {
      return this.record(
        await this.governance.supersedeQuestion({
          ...scopeOf(question),
          questionId,
          expectedRevision,
          note: 'Superseded by automation.',
          actor: managing(context),
        }),
      );
    } catch (error) {
      if (!(error instanceof ProjectGovernanceConflictError)) throw error;
      // A concurrent answer or dismissal invalidates the observed revision.
      // Only an already completed supersede can return as a replay.
      const current = await this.load(context, questionId);
      if (!isReplay(current)) throw error;
      await authorize(current);
      return this.record(current);
    }
  }

  /**
   * Return an answered, dismissed or deferred question to open. Unfinished
   * effects are cancelled; one a runner still holds (even past its lease)
   * refuses the reopen until `retryEffect` finishes it. A completed effect is
   * not undone.
   */
  async reopen(
    context: ProjectQuestionContext,
    input: { questionId: string; expectedRevision: number; note?: string },
  ): Promise<ProjectQuestionRecord> {
    this.enter(context);
    const question = await this.load(context, input.questionId);
    await this.require({
      ...context,
      action: 'reopen',
      question: await this.subject(question),
    });
    requireSeenRevision(question, input.expectedRevision);
    return this.record(
      await this.governance.reopenQuestion(
        {
          ...scopeOf(question),
          questionId: input.questionId,
          expectedRevision: input.expectedRevision,
          note: input.note,
          actor: managing(context),
        },
        {
          fromAnswered: true,
          within: async (db) => {
            const effects = await ProjectQuestionEffectCollection.create({
              db,
            });
            await withTenant({ tenantId: context.tenantId }, async () => {
              await lockEffects(
                db,
                effects.tableName,
                context.tenantId,
                input.questionId,
              );
              for (const effect of await effects.list({
                where: {
                  tenantId: context.tenantId,
                  questionId: input.questionId,
                  'status in': ['pending', 'failed'],
                },
              })) {
                // A runner past its lease may still be applying it, so only
                // a finished attempt releases the answer.
                if (effect.claimToken)
                  throw new ProjectGovernanceConflictError(
                    this.isRunning(effect)
                      ? 'The answer is still being applied. Try again shortly.'
                      : 'Applying the answer was interrupted. Retry the effect first.',
                  );
                effect.status = 'cancelled';
                await effect.save();
              }
            });
          },
        },
      ),
    );
  }

  async assign(
    context: ProjectQuestionContext,
    input: {
      questionId: string;
      expectedRevision: number;
      owner: ProjectGovernanceOwner | null;
      note?: string;
    },
  ): Promise<ProjectQuestionRecord> {
    this.enter(context);
    const question = await this.load(context, input.questionId);
    await this.require({
      ...context,
      action: 'assign',
      question: await this.subject(question),
      owner: input.owner,
    });
    requireSeenRevision(question, input.expectedRevision);
    return this.record(
      await this.governance.assignQuestion({
        ...scopeOf(question),
        questionId: input.questionId,
        expectedRevision: input.expectedRevision,
        owner: input.owner,
        note: input.note,
        actor: managing(context),
      }),
    );
  }

  async history(
    context: ProjectQuestionContext,
    questionId: string,
  ): Promise<ProjectQuestionHistoryEntry[]> {
    this.enter(context);
    const question = await this.load(context, questionId);
    await this.require({
      ...context,
      action: 'history',
      question: await this.subject(question),
    });
    const events = await this.collections.events.listForRecord({
      tenantId: context.tenantId,
      recordType: QUESTION_TYPE,
      recordId: questionId,
    });
    return events.map(historyEntry);
  }

  private enter(context: ProjectQuestionContext): void {
    // Fail closed before any read when the host supplied no authorization.
    if (!this.options.authorize)
      throw new ProjectGovernanceAuthorizationError(
        'No authorization is configured for project questions.',
      );
    if (!context?.tenantId?.trim())
      throw new TypeError('Tenant id is required.');
    if (
      !['user', 'agent', 'system'].includes(context.actor?.type) ||
      !context.actor.id?.trim()
    )
      throw new TypeError('A valid actor is required.');
    assertTenantReadAllowed(context.tenantId, 'ProjectQuestionsService');
  }

  private async require(
    request: ProjectQuestionAuthorizationRequest,
  ): Promise<void> {
    if ((await this.options.authorize?.(request)) !== true)
      throw new ProjectGovernanceAuthorizationError();
  }

  /** The one WHERE clause behind list and count; null when nothing shows. */
  private async filter(
    context: ProjectQuestionContext,
    input: ProjectQuestionListInput,
  ): Promise<{ from: string; params: unknown[] } | null> {
    const decision = await this.options.authorize?.({
      ...context,
      action: 'list',
    });
    let scope: ProjectQuestionListScope | null = null;
    if (decision !== true) {
      if (!decision || typeof decision !== 'object')
        throw new ProjectGovernanceAuthorizationError();
      scope = decision;
    }
    const params: unknown[] = [context.tenantId, context.tenantId];
    const where = ['q.tenant_id = ?'];
    const targetClause = (target: ProjectQuestionTarget) => {
      const { type, id } = requireTarget(target);
      params.push(type, id);
      return '(q.meta_type = ? AND q.meta_id = ?)';
    };
    const ownerClause = (owner: ProjectGovernanceOwner) => {
      params.push(owner.type, owner.id);
      return '(q.owner_type = ? AND q.owner_id = ?)';
    };
    if (scope) {
      const narrowed = scope.targets !== undefined || scope.owner !== undefined;
      const any = (scope.targets ?? []).map(targetClause);
      if (scope.owner?.id) any.push(ownerClause(scope.owner));
      if (narrowed ? !any.length : scope.visibility === undefined) return null;
      if (any.length) where.push(`(${any.join(' OR ')})`);
      if (scope.visibility !== undefined) {
        const allowed = VISIBILITIES.filter(
          (value) =>
            Array.isArray(scope.visibility) && scope.visibility.includes(value),
        );
        if (!allowed.length) return null;
        params.push(...allowed);
        where.push(`q.visibility IN (${allowed.map(() => '?').join(', ')})`);
      }
    }
    if (input.target) where.push(targetClause(input.target));
    if (input.owner) where.push(ownerClause(input.owner));
    const status = input.status ?? 'pending';
    if (status === 'pending') where.push("q.status IN ('open', 'deferred')");
    else if (status !== 'all') {
      params.push(status);
      where.push('q.status = ?');
    }
    const join = input.waitingOnly ? 'JOIN' : 'LEFT JOIN';
    return {
      from: `FROM "${this.collections.questions.tableName}" q ${join} "${this.collections.waiting.tableName}" w ON w.question_id = q.id AND w.tenant_id = ? WHERE ${where.join(' AND ')}`,
      // The join's tenant parameter precedes the WHERE parameters.
      params,
    };
  }

  private find(
    tenantId: string,
    questionId: string,
  ): Promise<ProjectQuestion | null> {
    return withTenant({ tenantId }, () =>
      this.collections.questions.findOne({
        where: { id: questionId, tenantId },
      }),
    );
  }

  private async load(
    context: ProjectQuestionContext,
    questionId: string,
  ): Promise<ProjectQuestion> {
    if (typeof questionId !== 'string' || !questionId.trim())
      throw new TypeError('Question id is required.');
    const question = isUuid(questionId)
      ? await this.find(context.tenantId, questionId)
      : null;
    if (!question) throw new ProjectQuestionNotFoundError();
    return question;
  }

  private async subject(
    question: ProjectQuestion,
  ): Promise<ProjectQuestionSubject> {
    return subjectOf(await this.record(question));
  }

  private async askOptions(
    context: ProjectQuestionContext,
    input: ProjectQuestionAskInput,
    waiting: ProjectWaitingDetails | null,
  ): Promise<ProjectQuestionOption[]> {
    if (input.options !== undefined && !Array.isArray(input.options))
      throw new TypeError('Project question options must be a list.');
    const options: ProjectQuestionOption[] = [];
    for (const { media, ...option } of input.options ?? []) {
      options.push({
        ...option,
        ...(media
          ? {
              media: await resolveProjectQuestionMedia(
                this.options.resolveAsset,
                {
                  tenantId: context.tenantId,
                  assetId: media.assetId,
                  label: media.label,
                  actor: context.actor,
                },
              ),
            }
          : {}),
      });
    }
    // With no choices, the recommendation is the one-click answer.
    if (!options.length && waiting) {
      const text = waiting.recommendation;
      options.push({
        id: 'recommended',
        label: text.length > 120 ? `${text.slice(0, 117).trimEnd()}...` : text,
        description: text,
        recommended: true,
      });
    }
    return parseQuestionOptions(serializeQuestionOptions(options));
  }

  private isRunning(effect: ProjectQuestionEffect): boolean {
    if (effect.status !== 'pending' || !effect.claimToken) return false;
    const claimed = effect.claimedAt ? new Date(effect.claimedAt).getTime() : 0;
    return (
      Date.now() - claimed < (this.options.effectLeaseMs ?? DEFAULT_LEASE_MS)
    );
  }

  /** Confirm the effect of the committed revision returned by answer(). */
  private async effectForAnswer(
    answer: ProjectQuestion,
  ): Promise<ProjectQuestionEffectState | null | undefined> {
    const effect = await withTenant({ tenantId: answer.tenantId }, () =>
      this.collections.effects.findOne({
        where: {
          tenantId: answer.tenantId,
          questionId: answer.id as string,
          answerRevision: answer.revision,
        },
      }),
    );
    if (!effect) return null;
    // Reopening can cancel an unfinished effect after the answer commits.
    if (effect.status === 'cancelled') return undefined;
    return this.effectState(effect);
  }

  /** Newest effect of the current answer. */
  private async currentEffect(
    question: ProjectQuestion,
  ): Promise<ProjectQuestionEffect | null> {
    if (question.status !== 'answered') return null;
    const [reopened, [effect]] = await withTenant(
      { tenantId: question.tenantId },
      () =>
        Promise.all([
          this.collections.events.list({
            where: {
              tenantId: question.tenantId,
              metaType: QUESTION_TYPE,
              metaId: question.id as string,
              action: 'reopened',
            },
          }),
          this.collections.effects.list({
            where: {
              tenantId: question.tenantId,
              questionId: question.id as string,
              'status in': ['pending', 'done', 'failed'],
            },
            orderBy: 'answerRevision DESC',
            limit: 1,
          }),
        ]),
    );
    // An effect from before the last reopen belongs to an earlier answer.
    const since = Math.max(0, ...reopened.map((e) => Number(e.revision)));
    return effect && Number(effect.answerRevision) > since ? effect : null;
  }

  /** Claim, run and record. False when the effect could not be claimed. */
  private async runEffect(
    context: ProjectQuestionContext,
    questionId: string,
    effectId: string,
  ): Promise<boolean> {
    const onAnswer = this.options.onAnswer;
    if (!onAnswer) return false;
    const { tenantId } = context;
    const token = randomUUID();
    const claimed = await this.withLockedEffect(
      tenantId,
      questionId,
      effectId,
      async (effect, db) => {
        if (effect.status !== 'pending' && effect.status !== 'failed')
          return null;
        if (this.isRunning(effect)) return null;
        const questions = await ProjectQuestionCollection.create({ db });
        const question = await questions.findOne({
          where: { id: questionId, tenantId },
        });
        if (question?.status !== 'answered') return null;
        effect.status = 'pending';
        effect.claimToken = token;
        effect.claimedAt = new Date();
        effect.attempts = Number(effect.attempts) + 1;
        await effect.save();
        return { effect, question };
      },
    );
    if (!claimed) return false;
    const { effect, question } = claimed;
    let failure: string | null = null;
    try {
      const done = await withTenant({ tenantId }, () =>
        this.collections.effects.list({
          where: { tenantId, questionId, status: 'done' },
          limit: 1,
        }),
      );
      const subject = await this.subject(question);
      await withTenant({ tenantId }, () =>
        onAnswer({
          effectId,
          tenantId,
          question: subject,
          selectedOptionId: effect.selectedOptionId,
          answer: effect.answer,
          answerMedia: question.getAnswerMedia(),
          answeredBy: {
            type: effect.answeredByType,
            id: effect.answeredById,
          },
          runBy: { type: context.actor.type, id: context.actor.id },
          attempt: Number(effect.attempts),
          previouslyApplied: done.length > 0,
        }),
      );
    } catch (error) {
      failure = (error instanceof Error ? error.message : String(error)).slice(
        0,
        500,
      );
    }
    await this.withLockedEffect(
      tenantId,
      questionId,
      effectId,
      async (current) => {
        // A runner that lost its claim still records success: the effect
        // happened, so a later answer must see it. Its failure is ignored.
        if (
          current.claimToken !== token &&
          (failure !== null || current.status === 'done')
        )
          return null;
        current.status = failure === null ? 'done' : 'failed';
        current.lastError = failure ?? '';
        current.claimToken = '';
        current.completedAt = failure === null ? new Date() : null;
        await current.save();
        return current;
      },
    );
    return true;
  }

  private async withLockedEffect<T>(
    tenantId: string,
    questionId: string,
    effectId: string,
    work: (effect: ProjectQuestionEffect, db: Database) => Promise<T>,
  ): Promise<T | null> {
    if (!this.db.transaction)
      throw new Error('Project question effects require transactions.');
    return this.db.transaction(async (db) => {
      const effects = await ProjectQuestionEffectCollection.create({ db });
      return withTenant({ tenantId }, async () => {
        await lockEffects(db, effects.tableName, tenantId, questionId);
        const effect = await effects.findOne({
          where: { id: effectId, tenantId, questionId },
        });
        return effect ? work(effect, db) : null;
      });
    });
  }

  private async record(
    question: ProjectQuestion,
  ): Promise<ProjectQuestionRecord> {
    const [record] = await this.records(question.tenantId, [question]);
    return record;
  }

  private async records(
    tenantId: string,
    questions: ProjectQuestion[],
  ): Promise<ProjectQuestionRecord[]> {
    if (!questions.length) return [];
    const ids = questions.map((question) => String(question.id));
    const [waiting, events, effects] = await withTenant({ tenantId }, () =>
      Promise.all([
        this.collections.waiting.list({
          where: { tenantId, 'questionId in': ids },
        }),
        this.collections.events.list({
          where: {
            tenantId,
            metaType: QUESTION_TYPE,
            'metaId in': ids,
            'action in': ['created', 'reopened'],
          },
        }),
        this.collections.effects.list({
          where: {
            tenantId,
            'questionId in': ids,
            'status in': ['pending', 'done', 'failed'],
          },
          orderBy: 'answerRevision ASC',
        }),
      ]),
    );
    const waitingBy = new Map(
      waiting.map((item) => [String(item.questionId), item]),
    );
    const askedBy = new Map<string, ProjectGovernanceEvent>();
    const reopenedAt = new Map<string, number>();
    for (const event of events) {
      const id = String(event.metaId);
      if (event.action === 'created') askedBy.set(id, event);
      else
        reopenedAt.set(
          id,
          Math.max(reopenedAt.get(id) ?? 0, Number(event.revision)),
        );
    }
    // Ascending order, so the newest effect wins.
    const effectBy = new Map(
      effects.map((effect) => [String(effect.questionId), effect]),
    );
    return questions.map((question) => {
      const id = String(question.id);
      const event = askedBy.get(id);
      const latest = effectBy.get(id);
      const effect =
        question.status === 'answered' &&
        latest &&
        Number(latest.answerRevision) > (reopenedAt.get(id) ?? 0)
          ? latest
          : undefined;
      const externalProjectRef = question.getExternalProjectRef();
      return {
        id,
        target: { type: question.metaType, id: String(question.metaId) },
        ...(externalProjectRef && { externalProjectRef }),
        prompt: question.prompt,
        status: question.status,
        revision: Number(question.revision),
        options: question.getOptions(),
        selectedOptionId: question.selectedOptionId,
        answer: question.answer,
        answerMedia: question.getAnswerMedia(),
        owner: ownerOf(question.ownerType, question.ownerId),
        askedBy: event ? { type: event.actorType, id: event.actorId } : null,
        visibility: question.visibility,
        contextReferences: question.getContextReferences(),
        askedAt: iso(question.created_at),
        answeredAt: iso(question.answeredAt),
        waiting: waitingDetails(waitingBy.get(id)),
        effect: effect ? this.effectState(effect) : null,
      };
    });
  }

  private effectState(
    effect: ProjectQuestionEffect,
  ): ProjectQuestionEffectState {
    return {
      id: String(effect.id),
      status: effect.status,
      running: this.isRunning(effect),
      attempts: Number(effect.attempts),
      selectedOptionId: effect.selectedOptionId,
      lastError: effect.lastError,
      completedAt: iso(effect.completedAt),
    };
  }
}

async function lockEffects(
  db: Database,
  tableName: string,
  tenantId: string,
  questionId: string,
): Promise<void> {
  await db.query(
    `UPDATE "${tableName}" SET attempts = attempts WHERE tenant_id = ? AND question_id = ?`,
    tenantId,
    questionId,
  );
}

function requireAutomation(context: ProjectQuestionContext): void {
  if (context.actor.type === 'user')
    throw new ProjectGovernanceAuthorizationError(
      'An automation actor is required.',
    );
}

function parseAttemptPart(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 200 ||
    value.includes('\u0000')
  )
    throw new TypeError(
      `Automation ${field} must be text of at most 200 characters.`,
    );
  return value;
}

function managing(context: ProjectQuestionContext): ProjectGovernanceActor {
  // The host's authorizer has already decided; governance only records who.
  return { type: context.actor.type, id: context.actor.id, canManage: true };
}

function subjectOf(record: ProjectQuestionRecord): ProjectQuestionSubject {
  return {
    id: record.id,
    target: record.target,
    status: record.status,
    visibility: record.visibility,
    owner: record.owner,
    askedBy: record.askedBy,
    waiting: record.waiting !== null,
  };
}

/**
 * Authorization saw `question` as loaded, before the write locks it. A caller
 * naming a later revision would write a state that was never authorized.
 */
function requireSeenRevision(
  question: ProjectQuestion,
  expected: number,
): void {
  if (Number.isSafeInteger(expected) && expected > Number(question.revision))
    throw new ProjectGovernanceConflictError();
}

function scopeOf(question: ProjectQuestion) {
  return {
    tenantId: question.tenantId,
    projectType: question.metaType,
    projectId: String(question.metaId),
  };
}

function requireTarget(target: ProjectQuestionTarget): ProjectQuestionTarget {
  const type = typeof target?.type === 'string' ? target.type.trim() : '';
  const id = typeof target?.id === 'string' ? target.id.trim() : '';
  if (!type.includes(':') || !id)
    throw new TypeError('A target needs a qualified type and an id.');
  return { type, id };
}

function parseRequestKey(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 200)
    throw new TypeError('Request key must be text of at most 200 characters.');
  return value;
}

function derivedId(...parts: string[]): string {
  const hash = createHash('sha256')
    .update(parts.join('\u0000'))
    .digest()
    .subarray(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function clamp(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function ownerOf(
  type: ProjectGovernanceOwner['type'] | '',
  id: string,
): ProjectGovernanceOwner | null {
  return type && id ? { type, id } : null;
}

function waitingDetails(
  item: ProjectWaitingItem | undefined,
): ProjectWaitingDetails | null {
  if (!item) return null;
  return {
    urgency: item.urgency,
    brief: item.brief,
    link: item.link,
    recommendation: item.recommendation,
    spend:
      item.spendAmountMinor === null || item.spendAmountMinor === undefined
        ? null
        : {
            amountMinor: Number(item.spendAmountMinor),
            currency: item.spendCurrency,
            recurring: item.spendCadence === 'recurring',
            unblocks: item.spendUnblocks,
          },
  };
}

function historyEntry(
  event: ProjectGovernanceEvent,
): ProjectQuestionHistoryEntry {
  const selection = event.getAnswerSelection();
  return {
    action: event.action,
    actor: { type: event.actorType, id: event.actorId },
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
    revision: Number(event.revision),
    note: event.note,
    value: event.value,
    selectedOptionId: selection?.selectedOptionId ?? '',
    media: selection?.media ?? null,
    fromOwner: ownerOf(event.fromOwnerType, event.fromOwnerId),
    toOwner: ownerOf(event.toOwnerType, event.toOwnerId),
    at: iso(event.created_at),
  };
}
