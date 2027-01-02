import {
  type AgentTurnOptions,
  runAgentTurn,
} from '@happyvertical/smrt-inference/server';
import type {
  ArtifactReference,
  CodingWorkspace,
  Worker,
  WorkerInput,
  WorkerResult,
} from './contracts.js';

type CliTool = AgentTurnOptions['tool'];

/** A trusted host binds a short-lived MCP grant, private CLI profile and transcript handling. */
export interface CliWorkerHost {
  prepare(
    input: WorkerInput,
    tool: CliTool,
  ): Promise<
    Pick<
      AgentTurnOptions,
      | 'mcpUrl'
      | 'host'
      | 'deps'
      | 'model'
      | 'effort'
      | 'emit'
      | 'worktree'
      | 'fallback'
    > &
      Required<Pick<AgentTurnOptions, 'worktree'>>
  >;
  /** Inspect and store workspace output independently of untrusted CLI text. */
  collect(
    input: WorkerInput,
    tool: CliTool,
  ): Promise<readonly ArtifactReference[]>;
}

function assertCodingWorkspace(input: WorkerInput) {
  const workspace = input.job.workspace as Partial<CodingWorkspace>;
  if (
    workspace.kind !== 'worktree' ||
    !workspace.repository ||
    !workspace.baseSha
  ) {
    throw new Error('Invalid coding workspace');
  }
}

/**
 * Built-in adapters use the owning CLI runner. A test seam is available for
 * exercising scoped dispatch without launching a person's CLI.
 */
export function createCliWorker(
  tool: CliTool,
  host: CliWorkerHost,
  run: typeof runAgentTurn = runAgentTurn,
): Worker {
  if (tool !== 'claude-code' && tool !== 'codex')
    throw new TypeError('Unsupported CLI worker');
  return {
    id: tool,
    metadata: { workspaceModes: ['read-write'] },
    async run(input): Promise<WorkerResult> {
      if (input.job.workspace.mode === 'read-only') {
        throw new Error('CLI worker requires a read-write workspace');
      }
      assertCodingWorkspace(input);
      const scoped = await host.prepare(input, tool);
      const confinement = scoped.worktree.confinement;
      if (
        confinement.taskId !== input.job.scope.taskId ||
        confinement.runId !== input.sessionId ||
        confinement.principalId !== input.job.scope.actorId
      ) {
        throw new Error('CLI worktree binding mismatch');
      }
      input.signal.throwIfAborted();
      const remaining = input.deadline - Date.now();
      if (remaining <= 0) throw new Error('Job timed out');
      const stop = await run({
        tool,
        text: `${input.instruction}

Scoped input, artifact and check-evidence references:
${JSON.stringify({
  inputs: input.job.workspace.inputs,
  artifacts: input.artifacts,
  feedback: input.feedback,
})}`,
        signal: input.signal,
        worktree: scoped.worktree,
        mcpUrl: scoped.mcpUrl,
        host: scoped.host,
        deps: {
          ...scoped.deps,
          limits: {
            ...scoped.deps.limits,
            turnTimeoutMs: Math.min(
              remaining,
              scoped.deps.limits?.turnTimeoutMs ?? remaining,
            ),
          },
        },
        emit: scoped.emit,
        model: scoped.model,
        effort: scoped.effort,
        fallback: scoped.fallback,
        limits: { turnTimeoutMs: remaining },
      });
      input.signal.throwIfAborted();
      if (stop !== 'complete') return { status: 'failed', feedback: [] };
      return {
        status: 'completed',
        artifacts: await host.collect(input, tool),
      };
    },
  };
}
