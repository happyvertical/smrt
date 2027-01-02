import type {
  ArtifactReference,
  UsageMetrics,
  Worker,
  WorkerInput,
  WorkerMetadata,
  WorkerResult,
} from './contracts.js';
import {
  assertRemoteAuthority,
  type RemoteSandboxHost,
  type RemoteSandboxProfile,
  type RemoteSandboxResult,
  validateRemoteSandboxProfile,
  withRemoteSandbox,
} from './remote-sandbox.js';
import {
  artifactReference,
  artifactReferences,
  identifier,
} from './validation.js';

export interface ConfiguredWorkerProfile extends RemoteSandboxProfile {
  promptMode: 'stdin' | 'argument';
  resultParser?: string;
}

export interface ConfiguredWorkerHost extends RemoteSandboxHost {
  /** Store bounded logs and execution metadata privately under the attempt's grant. */
  recordResult(
    input: WorkerInput,
    profile: ConfiguredWorkerProfile,
    result: RemoteSandboxResult,
  ): Promise<ArtifactReference>;
  /** Optional operator-registered parsers can reject exit-zero results. */
  resultParsers?: ReadonlyMap<string, (result: RemoteSandboxResult) => boolean>;
  /** Optional thin-adapter hook to extract provider token/cost usage (unknown stays null). */
  extractUsage?(
    result: RemoteSandboxResult,
    profile: ConfiguredWorkerProfile,
  ): UsageMetrics | null | undefined;
  /** Optional exclusive usage attribution hook. */
  onUsage?(input: WorkerInput, usage: UsageMetrics): Promise<void> | void;
}

export function validateConfiguredWorkerProfile(
  value: unknown,
): ConfiguredWorkerProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new TypeError('Invalid configured worker');
  const { promptMode, resultParser, ...base } = value as Record<
    string,
    unknown
  >;
  const profile = validateRemoteSandboxProfile(base);
  if (
    (promptMode !== 'stdin' && promptMode !== 'argument') ||
    (promptMode === 'argument' && profile.argv.at(-1) !== '--') ||
    (Object.hasOwn(value, 'resultParser') && !identifier(resultParser))
  ) {
    throw new TypeError('Invalid configured worker prompt or parser');
  }
  return {
    ...profile,
    promptMode,
    ...(typeof resultParser === 'string' ? { resultParser } : {}),
  };
}

function checkedResult(
  result: RemoteSandboxResult,
  limit: number,
): RemoteSandboxResult {
  if (
    !result ||
    !Number.isSafeInteger(result.exitCode) ||
    result.exitCode < 0 ||
    result.exitCode > 255 ||
    !Number.isSafeInteger(result.durationMs) ||
    result.durationMs < 0 ||
    !(result.stdout instanceof Uint8Array) ||
    !(result.stderr instanceof Uint8Array) ||
    result.stdout.byteLength + result.stderr.byteLength > limit
  ) {
    throw new Error('Invalid remote execution result');
  }
  return {
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    stdout: Uint8Array.from(result.stdout),
    stderr: Uint8Array.from(result.stderr),
  };
}

/** Run an operator-approved executable with a single stdin or positional prompt. */
export function createConfiguredWorker(
  config: unknown,
  host: ConfiguredWorkerHost,
  metadata?: WorkerMetadata,
): Worker {
  const profile = validateConfiguredWorkerProfile(config);
  const parser = profile.resultParser
    ? host.resultParsers?.get(profile.resultParser)
    : undefined;
  if (profile.resultParser && typeof parser !== 'function')
    throw new TypeError('Unknown configured result parser');
  Object.freeze(profile.argv);
  Object.freeze(profile);
  return {
    id: profile.id,
    metadata: {
      profileId: profile.id,
      workspaceModes: [profile.workspaceMode],
      ...metadata,
    },
    async run(input): Promise<WorkerResult> {
      return withRemoteSandbox(
        input,
        profile,
        host,
        async (handle, signal, scopedInput) => {
          const authority = () =>
            assertRemoteAuthority(scopedInput, profile, host, signal);
          const prompt = `${input.instruction}\n\nScoped input, artifact and check-evidence references:\n${JSON.stringify({ inputs: input.job.workspace.inputs, artifacts: input.artifacts, feedback: input.feedback })}`;
          if (
            prompt.includes('\0') ||
            Buffer.byteLength(prompt) >
              (profile.promptMode === 'argument' ? 32 * 1024 : 128 * 1024) ||
            (profile.promptMode === 'argument' &&
              Buffer.byteLength(
                JSON.stringify([profile.executable, ...profile.argv, prompt]),
              ) >
                128 * 1024)
          )
            throw new Error('Invalid or oversized CLI prompt');
          await authority();
          const result = checkedResult(
            await host.backend.exec(handle, {
              executable: profile.executable,
              argv:
                profile.promptMode === 'argument'
                  ? [...profile.argv, prompt]
                  : profile.argv,
              ...(profile.promptMode === 'stdin' ? { stdin: prompt } : {}),
              ...(profile.cwd ? { cwd: profile.cwd } : {}),
              timeoutMs: scopedInput.deadline - Date.now(),
              maxOutputBytes: profile.maxOutputBytes,
            }),
            profile.maxOutputBytes,
          );
          await authority();
          const extracted = host.extractUsage?.(
            structuredClone(result),
            profile,
          );
          const usage: UsageMetrics | undefined = extracted
            ? {
                ...extracted,
                scope: 'exclusive',
                parentRunId: scopedInput.sessionId,
                runId: scopedInput.attemptId,
              }
            : undefined;
          if (usage) {
            await host.onUsage?.(scopedInput, usage);
          }
          const log = await host.recordResult(
            scopedInput,
            profile,
            structuredClone(result),
          );
          if (!artifactReference(log))
            throw new Error('Invalid remote log reference');
          if (result.exitCode !== 0 || (parser && parser(result) !== true))
            return {
              status: 'failed',
              feedback: [log],
              ...(usage ? { usage } : {}),
            };
          await authority();
          const artifacts = await host.collect(scopedInput, profile, handle);
          if (
            !artifactReferences(artifacts) ||
            artifacts.length === 0 ||
            artifacts.length >= 64
          )
            throw new Error('Missing or invalid inspected workspace artifacts');
          return {
            status: 'completed',
            artifacts: [...structuredClone(artifacts), log],
            ...(usage ? { usage } : {}),
          };
        },
      );
    },
  };
}

/** Load a complete operator profile list before registering any workers. */
export function createConfiguredWorkers(
  config: unknown,
  host: ConfiguredWorkerHost,
): readonly Worker[] {
  if (!Array.isArray(config) || config.length === 0 || config.length > 64)
    throw new TypeError('Invalid configured worker list');
  const workers = Array.from(config, (profile) =>
    createConfiguredWorker(profile, host),
  );
  if (new Set(workers.map((worker) => worker.id)).size !== workers.length)
    throw new TypeError('Duplicate configured worker id');
  return workers;
}
