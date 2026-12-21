// Cookbook host "Waiting on you": decisions the owner has to make, raised by
// the assistant (or a connected AI client) and answered only by the owner, in
// the app. Built on smrt-projects' questions and waiting records; no model of
// its own.
//
// Two services over the same records, and never one shared service:
//
// - The TOOL side (assistant and MCP) can only raise, list and read. Its
//   authorizer allows exactly those three actions, only for an `agent` actor,
//   and only for a question owned by the human owner. It cannot answer,
//   dismiss, reopen, assign, supersede, retry or read history, whatever a
//   caller passes: the authorizer is the only gate the service has, because the
//   service itself marks every actor as a manager once the authorizer allows.
// - The OWNER side answers, dismisses and reopens. It is reachable only through
//   `createCookbookQuestions(...).owner`, which the host exposes to the owner's
//   same-origin session (`host.waiting`), never to a tool or an MCP route.
//
// An MCP call runs as the owner's own user id, so the actor type cannot tell
// the assistant from the owner there. The tool side therefore never uses the
// owner's identity as an actor: it always acts as an `agent` it names itself.

import {
  createProjectQuestionsAttentionSource,
  PROJECT_QUESTION_OPERATIONS,
  PROJECT_WAITING_URGENCIES,
  type ProjectQuestionAuthorizationRequest,
  type ProjectQuestionJsonSchema,
  type ProjectQuestionListScope,
  type ProjectQuestionRecord,
  ProjectQuestionsService,
  projectQuestionErrorCode,
  validateProjectQuestionInput,
} from '@happyvertical/smrt-projects/questions';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { CookbookAttentionSourceDefinition } from './attention.js';

export type IsQuestionsOwner = (
  tenantId: string,
  userId: string,
) => Promise<boolean>;

/** The verified principal of a session or token; the caller proves it. */
export interface QuestionsPrincipal {
  tenantId: string;
  userId: string;
}

/**
 * Where a tool call came from. Each carries the identity that scopes what it
 * may read back: the assistant's conversation (`threadId`), or an MCP caller's
 * credential (`tokenId`). Without one the caller can raise but never list or
 * read: there is no shared fallback root.
 */
export type QuestionsRaiser =
  | { surface: 'assistant'; threadId?: string; task?: string }
  | { surface: 'mcp'; tokenId?: string; client?: string; task?: string };

export class QuestionsError extends Error {
  constructor(
    readonly code:
      | 'forbidden'
      | 'not_found'
      | 'conflict'
      | 'invalid'
      | 'internal',
    message: string,
  ) {
    super(message);
    this.name = 'QuestionsError';
  }
}

/** Map any service failure to a code safe to show a caller. */
export function questionsFailure(error: unknown): QuestionsError {
  if (error instanceof QuestionsError) return error;
  const code = projectQuestionErrorCode(error);
  if (code === 'forbidden')
    return new QuestionsError('forbidden', 'This is not allowed.');
  if (code === 'not_found')
    return new QuestionsError('not_found', 'That item was not found.');
  if (code === 'conflict')
    return new QuestionsError(
      'conflict',
      'This item changed or was already decided. Review it again.',
    );
  if (code === 'invalid')
    return new QuestionsError(
      'invalid',
      error instanceof Error ? error.message : 'The request is not valid.',
    );
  return new QuestionsError('internal', 'The request failed.');
}

/**
 * The actor identity an agent raises under. A stable root plus an optional
 * short task label. The root is what a later read matches on, so it names the
 * one conversation (`assistant:<threadId>`) or credential
 * (`client:<label>#<tokenId>`) that raised the item, never a shared label. The
 * task label is caller-chosen text, shown to the owner as such.
 */
const SAFE = /[^\p{L}\p{N} ._:-]/gu;
const clean = (value: string | undefined, max: number) =>
  (value ?? '').replace(SAFE, '').trim().slice(0, max);

/** A root that cannot be matched later: no thread or token id was available. */
const UNSCOPED = '*';

export function raiserActorId(raiser: QuestionsRaiser): string {
  const root =
    raiser.surface === 'assistant'
      ? `assistant:${clean(raiser.threadId, 100) || UNSCOPED}`
      : `client:${clean(raiser.client, 60) || 'unnamed'}#${
          clean(raiser.tokenId, 100) || UNSCOPED
        }`;
  const task = clean(raiser.task, 60);
  return task ? `${root}/${task}` : root;
}

/** The part of an actor id before the task label. */
export const actorRoot = (id: string) => id.split('/')[0];
const ROOT =
  /^(assistant:[^/#*]{1,100}|client:[^/#*]{0,60}#[^/#*]{1,100}|assistant:\*|client:[^/#*]{0,60}#\*)$/;
const validAgent = (id: string) => ROOT.test(actorRoot(id));
/** Whether a root names one conversation or credential (so it can read back). */
const scoped = (id: string) => validAgent(id) && !actorRoot(id).endsWith('*');

/** The tool side: raise, list and read; nothing else, for any caller. */
export function toolAuthorizer(isOwner: IsQuestionsOwner) {
  return async (
    request: ProjectQuestionAuthorizationRequest,
  ): Promise<boolean | ProjectQuestionListScope> => {
    if (request.actor.type !== 'agent' || !validAgent(request.actor.id))
      return false;
    switch (request.action) {
      case 'ask':
        // The owner is always the tenant's human owner; an agent never owns a
        // question it raises, and a client-visible question is never raised.
        return (
          request.owner?.type === 'user' &&
          (request.visibility ?? 'internal') === 'internal' &&
          (await isOwner(request.tenantId, request.owner.id))
        );
      case 'list':
        return scoped(request.actor.id) ? { visibility: ['internal'] } : false;
      case 'read':
        return (
          scoped(request.actor.id) &&
          request.question?.askedBy?.type === 'agent' &&
          actorRoot(request.question.askedBy.id) === actorRoot(request.actor.id)
        );
      default:
        return false;
    }
  };
}

const OWNER_ACTIONS = new Set([
  'list',
  'read',
  'history',
  'answer',
  'dismiss',
  'reopen',
]);

/** The owner side: the tenant's human owner, for resolving; never raising. */
export function ownerAuthorizer(isOwner: IsQuestionsOwner) {
  return async (request: ProjectQuestionAuthorizationRequest) =>
    request.actor.type === 'user' &&
    OWNER_ACTIONS.has(request.action) &&
    (await isOwner(request.tenantId, request.actor.id));
}

const ask = PROJECT_QUESTION_OPERATIONS.find(
  (operation) => operation.name === 'ask',
)!;
const askProperties = ask.inputSchema.properties as Record<string, unknown>;

/** Raise input: the stock `ask` fields minus everything the host decides. */
export const RAISE_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    prompt: askProperties.prompt,
    options: askProperties.options,
    waiting: askProperties.waiting,
    target: askProperties.target,
    requestKey: askProperties.requestKey,
    task: { type: 'string', maxLength: 60 },
  },
  required: ['prompt', 'waiting'],
  additionalProperties: false,
} as const;

/** Open items one raiser may have waiting on the owner at once. */
export const MAX_OPEN_PER_RAISER = 25;

/** A target when the assistant names none: the raising conversation or task. */
const DEFAULT_TARGET_TYPE = '@happyvertical/smrt-template-sveltekit:Decision';

export type QuestionsStatusFilter = 'pending' | 'answered' | 'all';

/** Everything an assistant may see about a question: no text, no spend. */
export interface CoarseQuestion {
  id: string;
  status: ProjectQuestionRecord['status'];
  urgency: string | null;
  revision: number;
}

/** What the raiser reads back once the owner decided. */
export interface RaiserOutcome extends CoarseQuestion {
  decided: boolean;
  /** The owner's choice or words: the one deliberate exception. */
  selectedOptionId?: string;
  answer?: string;
  decidedAt?: string | null;
}

const coarse = (question: ProjectQuestionRecord): CoarseQuestion => ({
  id: question.id,
  status: question.status,
  urgency: question.waiting?.urgency ?? null,
  revision: question.revision,
});

export function createCookbookQuestions(options: {
  database: () => Promise<DatabaseInterface>;
  isOwner: IsQuestionsOwner;
}) {
  let services:
    | {
        db: DatabaseInterface;
        tool: Promise<ProjectQuestionsService>;
        owner: Promise<ProjectQuestionsService>;
      }
    | undefined;
  const build = async () => {
    const db = await options.database();
    if (services?.db !== db)
      services = {
        db,
        tool: ProjectQuestionsService.create(
          { db },
          { authorize: toolAuthorizer(options.isOwner) },
        ),
        owner: ProjectQuestionsService.create(
          { db },
          { authorize: ownerAuthorizer(options.isOwner) },
        ),
      };
    return services;
  };
  const toolService = async () => (await build()).tool;
  const ownerService = async () => (await build()).owner;

  const raiserFrom = (root: string) => {
    const escaped = root.replace(/[\\%_]/g, (c) => `\\${c}`);
    return {
      clause: `w.raised_by_type = 'agent' AND (w.raised_by_id = ? OR w.raised_by_id LIKE ? ESCAPE '\\')`,
      params: [root, `${escaped}/%`],
    };
  };
  const FromRaiser =
    'FROM project_questions q JOIN project_waiting_items w ON w.question_id = q.id AND w.tenant_id = ?';

  /** Open or deferred items raised under one root (conversation or credential). */
  const openFromRaiser = async (tenantId: string, root: string) => {
    const db = (await build()).db;
    const from = raiserFrom(root);
    const { rows } = await withTenant({ tenantId }, () =>
      db.query(
        `SELECT COUNT(*) AS total ${FromRaiser} WHERE q.tenant_id = ? AND q.status IN ('open', 'deferred') AND ${from.clause}`,
        tenantId,
        tenantId,
        ...from.params,
      ),
    );
    return Number((rows[0] as { total?: unknown } | undefined)?.total ?? 0);
  };

  /** Ids and total of one root's items, filtered in the query (not after a page). */
  const idsFromRaiser = async (
    tenantId: string,
    root: string,
    status: QuestionsStatusFilter,
    limit: number,
  ) => {
    const db = (await build()).db;
    const from = raiserFrom(root);
    const statusClause =
      status === 'pending'
        ? "AND q.status IN ('open', 'deferred')"
        : status === 'answered'
          ? "AND q.status = 'answered'"
          : '';
    const order = PROJECT_WAITING_URGENCIES.map(
      (urgency, index) => `WHEN '${urgency}' THEN ${index}`,
    ).join(' ');
    const normal = PROJECT_WAITING_URGENCIES.indexOf('normal');
    const where = `WHERE q.tenant_id = ? ${statusClause} AND ${from.clause}`;
    return withTenant({ tenantId }, async () => {
      const page = await db.query(
        `SELECT q.id AS id ${FromRaiser} ${where} ORDER BY CASE w.urgency ${order} ELSE ${normal} END, q.created_at, q.id LIMIT ${limit}`,
        tenantId,
        tenantId,
        ...from.params,
      );
      const count = await db.query(
        `SELECT COUNT(*) AS total ${FromRaiser} ${where}`,
        tenantId,
        tenantId,
        ...from.params,
      );
      return {
        ids: page.rows.map((row) => String((row as { id: unknown }).id)),
        total: Number((count.rows[0] as { total?: unknown })?.total ?? 0),
      };
    });
  };

  /**
   * Whether this raise would only replay an item the same root already
   * raised under this request key (so the cap must not refuse a retry). The
   * stock `ask` derives the item from tenant, target and key; a match on the
   * root's own item for that target and prompt is the same request.
   */
  const isReplay = async (
    tenantId: string,
    actor: { type: 'agent'; id: string },
    target: { type: string; id: string },
    prompt: string,
    requestKey: unknown,
  ) => {
    if (typeof requestKey !== 'string' || !requestKey) return false;
    try {
      const { items } = await (await toolService()).list(
        { tenantId, actor },
        { status: 'all', waitingOnly: true, target, limit: 200 },
      );
      return items.some(
        (item) =>
          item.prompt === prompt &&
          item.askedBy?.type === 'agent' &&
          actorRoot(item.askedBy.id) === actorRoot(actor.id),
      );
    } catch {
      return false;
    }
  };

  const ownerContext = (principal: QuestionsPrincipal) => ({
    tenantId: principal.tenantId,
    actor: { type: 'user' as const, id: principal.userId },
  });

  /**
   * Raise, list and read for a tool call. `principal` is the owner the call
   * runs for (verified by the host); it is only ever used as the question's
   * owner, never as the actor.
   */
  const tools = {
    /** Returns the id, revision and status only: never the stored record. */
    async raise(
      principal: QuestionsPrincipal,
      raiser: QuestionsRaiser,
      input: Record<string, unknown>,
    ) {
      try {
        if (!(await options.isOwner(principal.tenantId, principal.userId)))
          throw new QuestionsError('forbidden', 'This is not allowed.');
        const invalid = validateProjectQuestionInput(
          RAISE_INPUT_SCHEMA as unknown as ProjectQuestionJsonSchema,
          input,
          'input',
        );
        if (invalid) throw new QuestionsError('invalid', invalid);
        const actor = {
          type: 'agent' as const,
          id: raiserActorId({
            ...raiser,
            task: raiser.task ?? (input.task as string | undefined),
          }),
        };
        const waiting = input.waiting as Record<string, unknown> | undefined;
        if (!waiting || typeof waiting !== 'object')
          throw new QuestionsError('invalid', 'waiting details are required.');
        const target = (input.target as { type: string; id: string }) ?? {
          type: DEFAULT_TARGET_TYPE,
          id: String(input.requestKey ?? actor.id),
        };
        // The cap is best-effort: the count and the insert are separate
        // statements, so concurrent raises can overshoot it by a few.
        if (
          (await openFromRaiser(principal.tenantId, actorRoot(actor.id))) >=
            MAX_OPEN_PER_RAISER &&
          !(await isReplay(
            principal.tenantId,
            actor,
            target,
            String(input.prompt ?? '').trim(),
            input.requestKey,
          ))
        )
          throw new QuestionsError(
            'invalid',
            `You already have ${MAX_OPEN_PER_RAISER} decisions waiting on the owner. Wait for some to be answered before raising more.`,
          );
        const { question, replay } = await (await toolService()).ask(
          { tenantId: principal.tenantId, actor },
          {
            target,
            prompt: String(input.prompt ?? ''),
            options: input.options as never,
            waiting: waiting as never,
            requestKey:
              typeof input.requestKey === 'string'
                ? input.requestKey
                : undefined,
            // Forced: whatever the caller passed, the owner is the human owner.
            owner: { type: 'user', id: principal.userId },
            visibility: 'internal',
          },
        );
        return { ...coarse(question), replay };
      } catch (error) {
        throw questionsFailure(error);
      }
    },

    /** The caller's own raised items, coarse. */
    async list(
      principal: QuestionsPrincipal,
      raiser: QuestionsRaiser,
      input: { status?: QuestionsStatusFilter } = {},
    ) {
      try {
        if (!(await options.isOwner(principal.tenantId, principal.userId)))
          throw new QuestionsError('forbidden', 'This is not allowed.');
        const actor = { type: 'agent' as const, id: raiserActorId(raiser) };
        if (!scoped(actor.id))
          throw new QuestionsError('forbidden', 'This is not allowed.');
        const status =
          input.status === 'answered' || input.status === 'all'
            ? input.status
            : 'pending';
        const { ids, total } = await idsFromRaiser(
          principal.tenantId,
          actorRoot(actor.id),
          status,
          200,
        );
        const service = await toolService();
        const items: ProjectQuestionRecord[] = [];
        for (const id of ids) {
          // The authorizer re-checks the root for every read.
          const item = await service
            .get({ tenantId: principal.tenantId, actor }, id)
            .catch(() => null);
          if (
            item?.askedBy?.type === 'agent' &&
            actorRoot(item.askedBy.id) === actorRoot(actor.id)
          )
            items.push(item);
        }
        return { total, items: items.map(coarse) };
      } catch (error) {
        throw questionsFailure(error);
      }
    },

    /**
     * The outcome of an item the caller raised. Pending: coarse only. Decided:
     * the owner's answer, so blocked work can continue. Nothing is acted on.
     */
    async read(
      principal: QuestionsPrincipal,
      raiser: QuestionsRaiser,
      questionId: string,
    ): Promise<RaiserOutcome> {
      try {
        if (!(await options.isOwner(principal.tenantId, principal.userId)))
          throw new QuestionsError('forbidden', 'This is not allowed.');
        const actor = { type: 'agent' as const, id: raiserActorId(raiser) };
        if (!scoped(actor.id))
          throw new QuestionsError('forbidden', 'This is not allowed.');
        const question = await (await toolService()).get(
          { tenantId: principal.tenantId, actor },
          questionId,
        );
        const decided = question.status === 'answered';
        return {
          ...coarse(question),
          decided,
          ...(decided
            ? {
                selectedOptionId: question.selectedOptionId,
                answer: question.answer,
                decidedAt: question.answeredAt,
              }
            : {}),
        };
      } catch (error) {
        throw questionsFailure(error);
      }
    },
  };

  /** The owner's own queue. The caller has verified the session principal. */
  const owner = {
    async list(
      principal: QuestionsPrincipal,
      input: {
        status?: 'pending' | 'answered' | 'dismissed' | 'all';
        limit?: number;
      } = {},
    ) {
      try {
        return await (await ownerService()).list(ownerContext(principal), {
          status: input.status ?? 'pending',
          waitingOnly: true,
          limit: Math.min(Math.max(input.limit ?? 200, 1), 200),
        });
      } catch (error) {
        throw questionsFailure(error);
      }
    },
    async get(principal: QuestionsPrincipal, questionId: string) {
      try {
        return await (await ownerService()).get(
          ownerContext(principal),
          questionId,
        );
      } catch (error) {
        throw questionsFailure(error);
      }
    },
    async answer(
      principal: QuestionsPrincipal,
      input: {
        questionId: string;
        expectedRevision: number;
        selectedOptionId?: string;
        answer?: string;
        requestKey?: string;
      },
    ) {
      try {
        return await (await ownerService()).answer(
          ownerContext(principal),
          input,
        );
      } catch (error) {
        throw questionsFailure(error);
      }
    },
    async dismiss(
      principal: QuestionsPrincipal,
      input: { questionId: string; expectedRevision: number; note?: string },
    ) {
      try {
        return await (await ownerService()).dismiss(ownerContext(principal), {
          questionId: input.questionId,
          expectedRevision: input.expectedRevision,
          note: input.note?.trim() || 'Dismissed by the owner',
        });
      } catch (error) {
        throw questionsFailure(error);
      }
    },
    async reopen(
      principal: QuestionsPrincipal,
      input: { questionId: string; expectedRevision: number },
    ) {
      try {
        return await (await ownerService()).reopen(
          ownerContext(principal),
          input,
        );
      } catch (error) {
        throw questionsFailure(error);
      }
    },
  };

  /**
   * The attention source: pending questions owned by this owner, each linking
   * to /waiting. A source that cannot be read throws (the stock source answers
   * `null` for an invalid scope, which would otherwise read as "nothing").
   */
  const attentionSource = (): CookbookAttentionSourceDefinition => ({
    id: 'questions',
    load: async (principal) => {
      const source = createProjectQuestionsAttentionSource({
        service: await ownerService(),
      });
      const rows = await source.list({
        tenantId: principal.tenantId,
        subject: principal.userId,
        permissions: [],
      });
      if (rows === null) throw new Error('Questions scope was refused');
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        href: '/waiting',
        data: {
          kind: 'question' as const,
          questionId: row.id.replace(/^project-question-/, ''),
          ...(row.urgency ? { urgency: row.urgency } : {}),
        },
      }));
    },
  });

  return { tools, owner, attentionSource };
}

export type CookbookQuestions = ReturnType<typeof createCookbookQuestions>;

/** The ids that make up the questions model closure, for activation. */
export const QUESTION_MODEL_IDS = [
  '@happyvertical/smrt-projects:ProjectQuestion',
  '@happyvertical/smrt-projects:ProjectDecision',
  '@happyvertical/smrt-projects:ProjectGovernanceEvent',
  '@happyvertical/smrt-projects:ProjectWaitingItem',
  '@happyvertical/smrt-projects:ProjectQuestionEffect',
] as const;

/** Tool definitions shared by the assistant and MCP surfaces. */
export const WAITING_TOOLS = [
  {
    name: 'waiting_raise',
    description:
      'Raise a decision for the owner instead of guessing. Give the question, a two-line brief, and your recommendation. It lands in the owner’s Waiting on you list; only the owner can answer it. Returns the item id: call waiting_read later to see the decision.',
    inputSchema: RAISE_INPUT_SCHEMA as unknown as Record<string, unknown>,
    effect: 'write',
  },
  {
    name: 'waiting_list',
    description:
      'List the decisions you raised that are still waiting (or answered), by id, status and urgency only.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'answered', 'all'] },
      },
      additionalProperties: false,
    } as Record<string, unknown>,
    effect: 'read',
  },
  {
    name: 'waiting_read',
    description:
      'Read the outcome of a decision you raised: still waiting, or the owner’s answer. Nothing is done on the owner’s behalf; continue your work from the answer.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', maxLength: 100 } },
      required: ['id'],
      additionalProperties: false,
    } as Record<string, unknown>,
    effect: 'read',
  },
] as const;

export type WaitingToolName = (typeof WAITING_TOOLS)[number]['name'];

/** Run one waiting tool for an already verified owner and raiser. */
export async function runWaitingTool(
  questions: CookbookQuestions,
  name: WaitingToolName,
  principal: QuestionsPrincipal,
  raiser: QuestionsRaiser,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (name === 'waiting_raise')
    return { ...(await questions.tools.raise(principal, raiser, args)) };
  if (name === 'waiting_list')
    return {
      ...(await questions.tools.list(principal, raiser, {
        status: args.status as QuestionsStatusFilter | undefined,
      })),
    };
  return {
    ...(await questions.tools.read(principal, raiser, String(args.id ?? ''))),
  };
}
