import {
  type HeadlessTool,
  type HeadlessToolTurnOptions,
  type HeadlessToolTurnResult,
  runHeadlessToolTurn,
} from '@happyvertical/smrt-chat/headless';
import type {
  ArtifactReference,
  Job,
  JobKind,
  JobLimits,
  QuestionAnswerSubmission,
  UsageMetrics,
  WorkerMetadata,
  WorkerQuestion,
} from './contracts.js';
import {
  assertReviewerNotAuthor,
  isReviewJob,
  selectIndependentReviewer,
} from './jobs.js';
import { exactKeys, hasAllowedKeys, identifier } from './validation.js';

/** Input to evaluate whether a worker's question can be auto-answered by the foreman. */
export interface QuestionEvaluationInput {
  job: Job;
  question: WorkerQuestion;
  artifacts: readonly ArtifactReference[];
  feedback: readonly ArtifactReference[];
  context: readonly ArtifactReference[];
  principal: HeadlessToolTurnOptions['principal'];
  limits: JobLimits;
  signal: AbortSignal;
  deadline: number;
}

export type QuestionResolution =
  | {
      action: 'answer';
      answer: string;
      source: 'foreman-policy' | 'foreman-model';
      reason?: string;
    }
  | {
      action: 'park';
      reason?: string;
    };

export interface ChatDraftMessage {
  role: 'user' | 'assistant' | 'foreman' | 'system';
  content: string;
}

export interface ChatDraftInput {
  job: Job;
  question: WorkerQuestion;
  chatReference: ArtifactReference;
  messages: readonly ChatDraftMessage[];
  principal: HeadlessToolTurnOptions['principal'];
  limits: JobLimits;
  signal: AbortSignal;
  deadline: number;
}

export interface DraftedQuestionAnswer {
  questionId: string;
  answer: string;
  isOther: boolean;
  scopeChanged: boolean;
  summary: string;
  chatReference: ArtifactReference;
  confirmed: false;
}

export interface AnswerEvaluationInput {
  job: Job;
  question: WorkerQuestion;
  submission: QuestionAnswerSubmission;
  workers: readonly string[];
  workerMetadata?: ReadonlyMap<string, WorkerMetadata>;
  jobKind?: Pick<JobKind, 'id' | 'category' | 'workspaceMode'>;
  artifacts: readonly ArtifactReference[];
  feedback: readonly ArtifactReference[];
  context: readonly ArtifactReference[];
  principal: HeadlessToolTurnOptions['principal'];
  limits: JobLimits;
  signal: AbortSignal;
  deadline: number;
}

export type AnswerEvaluation =
  | {
      action: 'resume';
      worker?: string;
      instruction: string;
    }
  | {
      action: 'replan';
      worker?: string;
      instruction: string;
      taskUpdate: string;
      followUpQuestion?: WorkerQuestion;
    };

/** Host-resolved model, explicitly approved read-only tools, and optional policies. */
export interface ForemanOptions
  extends Pick<
    HeadlessToolTurnOptions,
    'ai' | 'db' | 'model' | 'audit' | 'postgresRls'
  > {
  readOnlyTools?: readonly HeadlessTool[];
  onUsage?(usage: UsageMetrics): Promise<void> | void;
  questionPolicy?(
    input: QuestionEvaluationInput,
  ): Promise<QuestionResolution | undefined> | QuestionResolution | undefined;
}

export interface ForemanInput {
  job: Job;
  workers: readonly string[];
  workerMetadata?: ReadonlyMap<string, WorkerMetadata>;
  jobKind?: Pick<JobKind, 'id' | 'category' | 'workspaceMode'>;
  artifacts: readonly ArtifactReference[];
  feedback: readonly ArtifactReference[];
  context: readonly ArtifactReference[];
  principal: HeadlessToolTurnOptions['principal'];
  limits: JobLimits;
  signal: AbortSignal;
  deadline: number;
}

export interface ForemanDecision {
  worker: string;
  instruction: string;
}

export interface Foreman {
  decide(input: ForemanInput): Promise<ForemanDecision>;
  evaluateQuestion?(
    input: QuestionEvaluationInput,
  ): Promise<QuestionResolution>;
  draftAnswerFromChat?(input: ChatDraftInput): Promise<DraftedQuestionAnswer>;
  evaluateAnswer?(input: AnswerEvaluationInput): Promise<AnswerEvaluation>;
}

/**
 * Owner confirmation helper for `"Answer from this chat"`. Produces a
 * confirmed `QuestionAnswerSubmission` carrying `chatReference`.
 */
export function confirmDraftedAnswer(
  draft: DraftedQuestionAnswer,
  target: { sessionId: string; attemptId: string; revision: number },
  options: { editedAnswer?: string; confirmedBy?: string } = {},
): QuestionAnswerSubmission {
  const answer = (options.editedAnswer ?? draft.answer).trim();
  if (!answer || answer.length > 16_384) {
    throw new TypeError('Confirmed answer must be a non-empty bounded string');
  }
  return {
    sessionId: target.sessionId,
    attemptId: target.attemptId,
    revision: target.revision,
    questionId: draft.questionId,
    answer,
    isOther: draft.isOther || options.editedAnswer !== undefined,
    chatReference: structuredClone(draft.chatReference),
    ...(options.confirmedBy ? { confirmedBy: options.confirmedBy } : {}),
  };
}

/** A host-selected worker receives the admitted job instruction without a model turn. */
export class FixedWorkerForeman implements Foreman {
  constructor(private readonly workerId: string) {
    if (!identifier(workerId)) throw new TypeError('Invalid fixed worker');
  }

  async decide(input: ForemanInput): Promise<ForemanDecision> {
    input.signal.throwIfAborted();
    if (!input.workers.includes(this.workerId)) {
      throw new Error('Unknown fixed worker');
    }
    if (isReviewJob(input.job, input.jobKind)) {
      assertReviewerNotAuthor(
        this.workerId,
        input.workerMetadata?.get(this.workerId),
        input.job.author,
      );
    }
    return { worker: this.workerId, instruction: input.job.instruction };
  }
}

/** Plans the next bounded worker step and evaluates worker questions/answers. */
export class HeadlessForeman implements Foreman {
  constructor(
    private readonly options: ForemanOptions,
    private readonly turn: typeof runHeadlessToolTurn = runHeadlessToolTurn,
  ) {
    this.readOnlyTools();
  }

  private readOnlyTools() {
    const tools = this.options.readOnlyTools ?? [];
    for (const tool of tools) {
      if (!['get', 'list', 'read', 'search'].includes(tool.operation.action)) {
        throw new TypeError('Foreman tools must be read-only');
      }
    }
    return tools;
  }

  private async runTurn(
    job: Job,
    principal: HeadlessToolTurnOptions['principal'],
    messages: HeadlessToolTurnOptions['messages'],
    limits: JobLimits,
    deadline: number,
    signal: AbortSignal,
  ): Promise<HeadlessToolTurnResult> {
    const result = await this.turn({
      ai: this.options.ai,
      db: this.options.db,
      model: this.options.model,
      audit: this.options.audit,
      postgresRls: this.options.postgresRls,
      principal: {
        ...principal,
        bindingMetadata: {
          ...principal.bindingMetadata,
          harnessJobScope: { ...job.scope },
        },
      },
      tools: this.readOnlyTools(),
      messages,
      maxSteps: limits.foremanToolSteps,
      deadline,
      signal,
    });
    signal.throwIfAborted();
    await this.options.onUsage?.({
      totalTokens: result.usageKnown ? result.totalTokens : null,
      costUsd: null,
      costKnown: false,
      ...(this.options.model ? { model: this.options.model } : {}),
      scope: 'exclusive',
      runId: job.scope.jobId,
    });
    if (
      !['stop', 'no_tools'].includes(result.stoppedReason) ||
      result.capReason
    ) {
      throw new Error('Foreman turn stopped before deciding');
    }
    return result;
  }

  async decide(input: ForemanInput): Promise<ForemanDecision> {
    const {
      job,
      workers,
      workerMetadata,
      jobKind,
      artifacts,
      feedback,
      context,
      principal,
      limits,
      signal,
      deadline,
    } = input;

    const review = isReviewJob(job, jobKind);
    let candidateWorkers = [...workers];
    let preferredReviewers: string[] = [];
    if (review) {
      const selection = selectIndependentReviewer({
        candidates: workers,
        author: job.author,
        metadata: workerMetadata,
      });
      if (selection.eligible.length === 0) {
        throw new Error(
          'No eligible independent reviewer available (writer cannot review its own change)',
        );
      }
      candidateWorkers = selection.eligible;
      preferredReviewers = selection.preferred;
    }

    const result = await this.runTurn(
      job,
      principal,
      [
        {
          role: 'system',
          content: review
            ? 'Choose one independent registered reviewer worker (never the author) and write its read-only review instruction. Prefer workers with a distinct harness/model. Return only a JSON object with worker and instruction strings. You cannot dispatch, edit or publish.'
            : 'Choose one registered worker and write its next instruction. Return only a JSON object with worker and instruction strings. Repair any failed checks. You cannot dispatch, edit or publish.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: job.instruction,
            workers: candidateWorkers,
            ...(review
              ? {
                  preferredReviewers,
                  ...(job.author ? { excludeAuthor: job.author } : {}),
                }
              : {}),
            artifacts,
            feedback,
            context,
            workspace: {
              id: job.workspace.id,
              kind: job.workspace.kind,
              ...(job.workspace.mode ? { mode: job.workspace.mode } : {}),
              inputs: job.workspace.inputs,
            },
          }),
        },
      ],
      limits,
      deadline,
      signal,
    );

    const value: unknown = JSON.parse(result.content);
    if (
      !exactKeys(value, ['worker', 'instruction']) ||
      typeof value.worker !== 'string' ||
      !candidateWorkers.includes(value.worker) ||
      typeof value.instruction !== 'string' ||
      !value.instruction.trim() ||
      value.instruction.length > 16_384
    ) {
      throw new TypeError('Invalid foreman decision');
    }
    if (review) {
      assertReviewerNotAuthor(
        value.worker,
        workerMetadata?.get(value.worker),
        job.author,
      );
    }
    return { worker: value.worker, instruction: value.instruction };
  }

  async evaluateQuestion(
    input: QuestionEvaluationInput,
  ): Promise<QuestionResolution> {
    input.signal.throwIfAborted();
    if (this.options.questionPolicy) {
      const policyDecision = await this.options.questionPolicy(input);
      if (policyDecision) return policyDecision;
    }

    const result = await this.runTurn(
      input.job,
      input.principal,
      [
        {
          role: 'system',
          content:
            'Evaluate a worker question against task policy and context. If answerable deterministically without owner approval, return JSON {"action":"answer","answer":"...","reason":"..."}. Otherwise park for owner input by returning JSON {"action":"park","reason":"..."}.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: input.job.instruction,
            question: input.question,
            artifacts: input.artifacts,
            feedback: input.feedback,
            context: input.context,
          }),
        },
      ],
      input.limits,
      input.deadline,
      input.signal,
    );

    const parsed: unknown = JSON.parse(result.content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError('Invalid question evaluation');
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.action === 'answer') {
      if (
        !hasAllowedKeys(obj, ['action', 'answer'], ['reason']) ||
        typeof obj.answer !== 'string' ||
        !obj.answer.trim() ||
        obj.answer.length > 16_384
      ) {
        throw new TypeError('Invalid foreman auto-answer');
      }
      return {
        action: 'answer',
        answer: obj.answer,
        source: 'foreman-model',
        ...(typeof obj.reason === 'string' ? { reason: obj.reason } : {}),
      };
    }
    if (obj.action === 'park' && hasAllowedKeys(obj, ['action'], ['reason'])) {
      return {
        action: 'park',
        ...(typeof obj.reason === 'string' ? { reason: obj.reason } : {}),
      };
    }
    throw new TypeError('Invalid question evaluation');
  }

  async draftAnswerFromChat(
    input: ChatDraftInput,
  ): Promise<DraftedQuestionAnswer> {
    const result = await this.runTurn(
      input.job,
      input.principal,
      [
        {
          role: 'system',
          content:
            'Draft a concise owner answer from the question-chat conversation for confirmation. Return JSON {"answer":"...","isOther":boolean,"scopeChanged":boolean,"summary":"..."}.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: input.job.instruction,
            question: input.question,
            chatReference: input.chatReference,
            messages: input.messages,
          }),
        },
      ],
      input.limits,
      input.deadline,
      input.signal,
    );

    const parsed: unknown = JSON.parse(result.content);
    if (
      !hasAllowedKeys(parsed, [
        'answer',
        'isOther',
        'scopeChanged',
        'summary',
      ]) ||
      typeof parsed.answer !== 'string' ||
      !parsed.answer.trim() ||
      parsed.answer.length > 16_384 ||
      typeof parsed.isOther !== 'boolean' ||
      typeof parsed.scopeChanged !== 'boolean' ||
      typeof parsed.summary !== 'string'
    ) {
      throw new TypeError('Invalid drafted answer');
    }
    return {
      questionId: input.question.id,
      answer: parsed.answer,
      isOther: parsed.isOther,
      scopeChanged: parsed.scopeChanged,
      summary: parsed.summary,
      chatReference: structuredClone(input.chatReference),
      confirmed: false,
    };
  }

  async evaluateAnswer(
    input: AnswerEvaluationInput,
  ): Promise<AnswerEvaluation> {
    const review = isReviewJob(input.job, input.jobKind);
    const result = await this.runTurn(
      input.job,
      input.principal,
      [
        {
          role: 'system',
          content:
            'Evaluate the owner answer. If it simply clarifies the existing step, return JSON {"action":"resume","instruction":"...","worker":"optional"}. If an "Other" answer alters task scope or requires replanning, return JSON {"action":"replan","instruction":"...","taskUpdate":"...","worker":"optional","followUpQuestion":{"id":"...","prompt":"..."}?}.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: input.job.instruction,
            question: input.question,
            submission: input.submission,
            workers: input.workers,
            artifacts: input.artifacts,
            feedback: input.feedback,
            context: input.context,
          }),
        },
      ],
      input.limits,
      input.deadline,
      input.signal,
    );

    const parsed: unknown = JSON.parse(result.content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError('Invalid answer evaluation');
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.worker === 'string' && !input.workers.includes(obj.worker)) {
      throw new TypeError('Unknown worker in answer evaluation');
    }
    if (review && typeof obj.worker === 'string') {
      assertReviewerNotAuthor(
        obj.worker,
        input.workerMetadata?.get(obj.worker),
        input.job.author,
      );
    }
    if (obj.action === 'resume') {
      if (
        !hasAllowedKeys(obj, ['action', 'instruction'], ['worker']) ||
        typeof obj.instruction !== 'string' ||
        !obj.instruction.trim() ||
        obj.instruction.length > 16_384
      ) {
        throw new TypeError('Invalid resume answer evaluation');
      }
      return {
        action: 'resume',
        instruction: obj.instruction,
        ...(typeof obj.worker === 'string' ? { worker: obj.worker } : {}),
      };
    }
    if (obj.action === 'replan') {
      if (
        !hasAllowedKeys(
          obj,
          ['action', 'instruction', 'taskUpdate'],
          ['worker', 'followUpQuestion'],
        ) ||
        typeof obj.instruction !== 'string' ||
        !obj.instruction.trim() ||
        obj.instruction.length > 16_384 ||
        typeof obj.taskUpdate !== 'string' ||
        !obj.taskUpdate.trim()
      ) {
        throw new TypeError('Invalid replan answer evaluation');
      }
      let followUpQuestion: WorkerQuestion | undefined;
      if (obj.followUpQuestion !== undefined) {
        const fq = obj.followUpQuestion as Record<string, unknown>;
        if (
          !fq ||
          typeof fq !== 'object' ||
          Array.isArray(fq) ||
          !identifier(fq.id) ||
          typeof fq.prompt !== 'string' ||
          !fq.prompt.trim()
        ) {
          throw new TypeError('Invalid follow-up question');
        }
        followUpQuestion = {
          id: fq.id,
          prompt: fq.prompt,
          ...(Array.isArray(fq.options)
            ? {
                options: fq.options.filter(
                  (x): x is string => typeof x === 'string',
                ),
              }
            : {}),
          ...(typeof fq.allowOther === 'boolean'
            ? { allowOther: fq.allowOther }
            : {}),
        };
      }
      return {
        action: 'replan',
        instruction: obj.instruction,
        taskUpdate: obj.taskUpdate,
        ...(typeof obj.worker === 'string' ? { worker: obj.worker } : {}),
        ...(followUpQuestion ? { followUpQuestion } : {}),
      };
    }
    throw new TypeError('Invalid answer evaluation');
  }
}
