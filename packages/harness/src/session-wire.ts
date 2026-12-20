import type { JobScope, WorkerInput } from './contracts.js';
import {
  exactKeys,
  identifier,
  positiveInteger,
  sameScope,
} from './validation.js';

/** Work session wire v1. The authenticated host supplies the job scope separately. */
export interface SessionBinding {
  version: 1;
  tenantId: string;
  projectId: string;
  taskId: string;
  claimId: string;
  jobId: string;
  runSessionId: string;
  attemptId: string;
  workerSessionId: string;
  actorId: string;
}

export type SessionCommand = SessionBinding & { sequence: number } & (
    | { kind: 'prompt'; turnId: string; text: string }
    | { kind: 'cancel'; turnId: string }
    | { kind: 'finish'; turnId: string }
  );

export type SessionEventDetails =
  | { kind: 'opened'; turnId: string }
  | { kind: 'update'; turnId: string; text: string }
  | { kind: 'completed'; turnId: string; stopReason: string }
  | { kind: 'cancelled'; turnId: string }
  | { kind: 'busy'; turnId: string; message?: string }
  | { kind: 'closed'; turnId: string }
  | {
      kind: 'failed' | 'disconnected';
      turnId?: string;
      message?: string;
    };

export type SessionEvent = SessionBinding & {
  sequence: number;
} & SessionEventDetails;

export function sessionBinding(
  input: WorkerInput,
  workerSessionId: string,
): SessionBinding {
  const { tenantId, projectId, taskId, claimId, jobId, actorId } =
    input.job.scope;
  return {
    version: 1,
    tenantId,
    projectId,
    taskId,
    claimId,
    jobId,
    runSessionId: input.sessionId,
    attemptId: input.attemptId,
    workerSessionId,
    actorId,
  };
}

function parseCommand(value: unknown, binding: SessionBinding): SessionCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid session command');
  const command = value as Record<string, unknown>;
  const fields = [...Object.keys(binding), 'sequence', 'kind', 'turnId'];
  if (command.kind === 'prompt') fields.push('text');
  if (
    !exactKeys(command, fields) ||
    !Object.entries(binding).every(([key, field]) => command[key] === field) ||
    typeof command.sequence !== 'number' ||
    !positiveInteger(command.sequence) ||
    !identifier(command.turnId) ||
    (command.kind !== 'prompt' &&
      command.kind !== 'cancel' &&
      command.kind !== 'finish') ||
    (command.kind === 'prompt' &&
      (typeof command.text !== 'string' ||
        !command.text.trim() ||
        command.text.length > 16_384))
  )
    throw new Error('Invalid session command');
  const base = {
    ...binding,
    sequence: command.sequence,
    turnId: command.turnId,
  };
  if (command.kind === 'prompt' && typeof command.text === 'string')
    return { ...base, kind: 'prompt', text: command.text };
  if (command.kind === 'cancel') return { ...base, kind: 'cancel' };
  return { ...base, kind: 'finish' };
}

interface RegisteredSession {
  binding: SessionBinding;
  scope: JobScope;
  receive(command: SessionCommand): Promise<void>;
}

/** Shared by the worker factory and the Work-facing authenticated host. No
 * unbound session, provider session ID or asserted actor can route a command. */
export class ActiveSessionRouter {
  private readonly sessions = new Map<string, RegisteredSession>();

  register(
    input: WorkerInput,
    binding: SessionBinding,
    receive: RegisteredSession['receive'],
  ): () => void {
    const canonical = sessionBinding(input, binding.workerSessionId);
    if (
      !identifier(binding.workerSessionId) ||
      !exactKeys(binding, Object.keys(canonical)) ||
      !Object.entries(canonical).every(
        ([key, value]) => binding[key as keyof SessionBinding] === value,
      )
    )
      throw new Error('Invalid worker session binding');
    if (
      this.sessions.has(binding.workerSessionId) ||
      [...this.sessions.values()].some(
        ({ binding: active }) =>
          active.jobId === binding.jobId &&
          active.runSessionId === binding.runSessionId &&
          active.attemptId === binding.attemptId &&
          active.tenantId === binding.tenantId,
      )
    )
      throw new Error('Worker session already active');
    const entry = {
      binding: structuredClone(binding),
      scope: structuredClone(input.job.scope),
      receive,
    };
    this.sessions.set(binding.workerSessionId, entry);
    return () => {
      if (this.sessions.get(binding.workerSessionId) === entry)
        this.sessions.delete(binding.workerSessionId);
    };
  }

  async receive(value: unknown, authenticatedScope: JobScope): Promise<void> {
    const id = (value as { workerSessionId?: unknown } | null)?.workerSessionId;
    const session = typeof id === 'string' ? this.sessions.get(id) : undefined;
    if (!session || !sameScope(session.scope, authenticatedScope))
      throw new Error('Session authority denied');
    const command = parseCommand(value, session.binding);
    await session.receive(command);
  }
}
