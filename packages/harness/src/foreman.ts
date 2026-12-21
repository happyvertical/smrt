import {
  type HeadlessTool,
  type HeadlessToolTurnOptions,
  runHeadlessToolTurn,
} from '@happyvertical/smrt-chat/headless';
import type { ArtifactReference, Job, JobLimits } from './contracts.js';
import { exactKeys, identifier } from './validation.js';

/** Host-resolved model and explicitly approved read-only tool definitions. */
export interface ForemanOptions
  extends Pick<
    HeadlessToolTurnOptions,
    'ai' | 'db' | 'model' | 'audit' | 'postgresRls'
  > {
  readOnlyTools?: readonly HeadlessTool[];
}

export interface ForemanInput {
  job: Job;
  workers: readonly string[];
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

/** A host-selected worker receives the admitted job instruction without a model turn. */
export class FixedWorkerForeman {
  constructor(private readonly workerId: string) {
    if (!identifier(workerId)) throw new TypeError('Invalid fixed worker');
  }

  async decide(input: ForemanInput): Promise<ForemanDecision> {
    input.signal.throwIfAborted();
    if (!input.workers.includes(this.workerId)) {
      throw new Error('Unknown fixed worker');
    }
    return { worker: this.workerId, instruction: input.job.instruction };
  }
}

/** Plans the next bounded worker step. It cannot dispatch, check, publish or edit. */
export class HeadlessForeman {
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

  async decide(input: ForemanInput): Promise<ForemanDecision> {
    const {
      job,
      workers,
      artifacts,
      feedback,
      context,
      principal,
      limits,
      signal,
      deadline,
    } = input;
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
      messages: [
        {
          role: 'system',
          content:
            'Choose one registered worker and write its next instruction. Return only a JSON object with worker and instruction strings. Repair any failed checks. You cannot dispatch, edit or publish.',
        },
        {
          role: 'user',
          content: JSON.stringify({
            instruction: job.instruction,
            workers,
            artifacts,
            feedback,
            context,
            workspace: {
              id: job.workspace.id,
              kind: job.workspace.kind,
              inputs: job.workspace.inputs,
            },
          }),
        },
      ],
      maxSteps: limits.foremanToolSteps,
      deadline,
      signal,
    });
    signal.throwIfAborted();
    if (
      !['stop', 'no_tools'].includes(result.stoppedReason) ||
      result.capReason
    ) {
      throw new Error('Foreman turn stopped before deciding');
    }
    const value: unknown = JSON.parse(result.content);
    if (
      !exactKeys(value, ['worker', 'instruction']) ||
      typeof value.worker !== 'string' ||
      !workers.includes(value.worker) ||
      typeof value.instruction !== 'string' ||
      !value.instruction.trim() ||
      value.instruction.length > 16_384
    ) {
      throw new TypeError('Invalid foreman decision');
    }
    return { worker: value.worker, instruction: value.instruction };
  }
}
