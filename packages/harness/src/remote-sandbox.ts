import { createHash } from 'node:crypto';
import type { ArtifactReference, WorkerInput } from './contracts.js';
import { exactKeys, identifier, validScope } from './validation.js';

// Structural host capability compatible with the SDK's SandboxBackend. The
// harness does not choose the backend, dispatch credentials or workspace source.
export interface RemoteSandboxHandle {
  id: string;
  scopeId: string;
}

export interface RemoteSandboxProcessCommand {
  executable: string;
  argv?: readonly string[];
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface RemoteSandboxCommand extends RemoteSandboxProcessCommand {
  stdin?: string | Uint8Array;
}

export interface RemoteSandboxExit {
  exitCode: number;
  durationMs: number;
}

export interface RemoteSandboxResult extends RemoteSandboxExit {
  stdout: Uint8Array;
  stderr: Uint8Array;
}

export interface RemoteSandboxProcess {
  stdout: AsyncIterable<Uint8Array>;
  stderr: AsyncIterable<Uint8Array>;
  writeInput(bytes: Uint8Array): Promise<void>;
  closeInput(): Promise<void>;
  wait(): Promise<RemoteSandboxExit>;
  cancel(): Promise<void>;
}

export interface RemoteSandboxBackend {
  start(request: {
    scopeId: string;
    idempotencyKey: string;
    imageRef: string;
    workspaceRef: string;
    credentialRef?: string;
    timeoutMs?: number;
  }): Promise<RemoteSandboxHandle>;
  status(
    handle: RemoteSandboxHandle,
  ): Promise<'running' | 'starting' | 'stopped'>;
  exec(
    handle: RemoteSandboxHandle,
    command: RemoteSandboxCommand,
  ): Promise<RemoteSandboxResult>;
  openProcess(
    handle: RemoteSandboxHandle,
    command: RemoteSandboxProcessCommand,
  ): Promise<RemoteSandboxProcess>;
  readFile(
    handle: RemoteSandboxHandle,
    path: string,
    maxBytes?: number,
  ): Promise<Uint8Array>;
  writeFile(
    handle: RemoteSandboxHandle,
    path: string,
    bytes: Uint8Array,
  ): Promise<void>;
  stop(handle: RemoteSandboxHandle): Promise<void>;
}

export interface SandboxProfileBase {
  id: string;
  imageRef: string;
  workspaceMode: 'read-only' | 'read-write';
  timeoutMs: number;
  maxOutputBytes: number;
  credentialRef?: string;
  cwd?: string;
}

export interface RemoteSandboxProfile extends SandboxProfileBase {
  executable: string;
  argv: readonly string[];
}

export interface RemoteSandboxBinding {
  scopeId: string;
  workspaceRef: string;
  imageRef: string;
  credentialRef?: string;
}

/** The trusted host resolves live claim, image, workspace mode and login grants. */
export interface RemoteSandboxHost {
  backend: RemoteSandboxBackend;
  authorize(
    input: WorkerInput,
    profile: RemoteSandboxProfile,
  ): Promise<boolean>;
  prepare(
    input: WorkerInput,
    profile: RemoteSandboxProfile,
  ): Promise<RemoteSandboxBinding>;
  collect(
    input: WorkerInput,
    profile: RemoteSandboxProfile,
    handle: RemoteSandboxHandle,
  ): Promise<readonly ArtifactReference[]>;
}

export const maxSandboxTimeoutMs = 24 * 60 * 60 * 1000;
export const maxSandboxOutputBytes = 16 * 1024 * 1024;
const maxArgvBytes = 128 * 1024;

export function boundedPositiveInt(
  value: unknown,
  limit: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= limit
  );
}

function directArg(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Buffer.byteLength(value) <= 32 * 1024 &&
    !value.includes('\0')
  );
}

export function validSandboxWorkspacePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 1024 &&
    (value === '.' ||
      (/^[\w.+-]+(?:\/[\w.+-]+)*$/.test(value) &&
        !value
          .split('/')
          .some((segment) => segment === '..' || segment === '.')))
  );
}

/** Validate operator-owned configuration at registration, and snapshot it. */
export function validateRemoteSandboxProfile(
  value: unknown,
): RemoteSandboxProfile {
  const required = [
    'id',
    'imageRef',
    'executable',
    'argv',
    'workspaceMode',
    'timeoutMs',
    'maxOutputBytes',
  ];
  const optional = ['credentialRef', 'cwd'];
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !exactKeys(value, [
      ...required,
      ...optional.filter((key) => Object.hasOwn(value, key)),
    ])
  ) {
    throw new TypeError('Invalid remote sandbox profile');
  }
  if (
    !identifier(value.id) ||
    !identifier(value.imageRef) ||
    typeof value.executable !== 'string' ||
    value.executable.length > 256 ||
    !/^(?:\/[\w.+-]+)*\/?[\w.+-]+$/.test(value.executable) ||
    value.executable.startsWith('-') ||
    value.executable
      .split('/')
      .some((segment) => segment === '.' || segment === '..') ||
    !Array.isArray(value.argv) ||
    value.argv.length > 128 ||
    !Array.from(value.argv).every(directArg) ||
    Buffer.byteLength(JSON.stringify([value.executable, ...value.argv])) >
      maxArgvBytes ||
    (value.workspaceMode !== 'read-only' &&
      value.workspaceMode !== 'read-write') ||
    !boundedPositiveInt(value.timeoutMs, maxSandboxTimeoutMs) ||
    !boundedPositiveInt(value.maxOutputBytes, maxSandboxOutputBytes) ||
    (Object.hasOwn(value, 'credentialRef') &&
      !identifier(value.credentialRef)) ||
    (Object.hasOwn(value, 'cwd') && !validSandboxWorkspacePath(value.cwd))
  ) {
    throw new TypeError('Invalid remote sandbox profile');
  }
  return {
    id: value.id,
    imageRef: value.imageRef,
    executable: value.executable,
    argv: [...value.argv],
    workspaceMode: value.workspaceMode,
    timeoutMs: value.timeoutMs,
    maxOutputBytes: value.maxOutputBytes,
    ...(typeof value.credentialRef === 'string'
      ? { credentialRef: value.credentialRef }
      : {}),
    ...(typeof value.cwd === 'string' ? { cwd: value.cwd } : {}),
  };
}

/** Full attempt binding, independent of field insertion order. */
export function remoteScopeId(input: WorkerInput): string {
  const scope = input.job.scope;
  if (
    !validScope(scope) ||
    !identifier(input.sessionId) ||
    !identifier(input.attemptId)
  )
    throw new TypeError('Invalid remote attempt scope');
  return `attempt-${createHash('sha256')
    .update(
      JSON.stringify([
        scope.actorId,
        scope.tenantId,
        scope.projectId,
        scope.taskId,
        scope.claimId,
        scope.contextId,
        scope.jobId,
        input.sessionId,
        input.attemptId,
      ]),
    )
    .digest('hex')}`;
}

export interface ScopedSandboxHost<P extends SandboxProfileBase> {
  backend: RemoteSandboxBackend;
  authorize(input: WorkerInput, profile: P): Promise<boolean>;
  prepare(input: WorkerInput, profile: P): Promise<RemoteSandboxBinding>;
}

export async function assertSandboxAuthority<P extends SandboxProfileBase>(
  input: WorkerInput,
  profile: P,
  host: ScopedSandboxHost<P>,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  if (
    Date.now() >= input.deadline ||
    (await host.authorize(input, profile)) !== true
  )
    throw new Error('Remote attempt authority denied or expired');
  signal.throwIfAborted();
  if (Date.now() >= input.deadline) throw new Error('Remote attempt expired');
}

export async function assertRemoteAuthority(
  input: WorkerInput,
  profile: RemoteSandboxProfile,
  host: RemoteSandboxHost,
  signal: AbortSignal,
): Promise<void> {
  return assertSandboxAuthority(input, profile, host, signal);
}

function validateBinding<P extends SandboxProfileBase>(
  value: unknown,
  profile: P,
  scopeId: string,
): RemoteSandboxBinding {
  const keys = ['scopeId', 'workspaceRef', 'imageRef'];
  if (
    !exactKeys(
      value,
      profile.credentialRef === undefined ? keys : [...keys, 'credentialRef'],
    ) ||
    value.scopeId !== scopeId ||
    value.imageRef !== profile.imageRef ||
    value.credentialRef !== profile.credentialRef ||
    !identifier(value.workspaceRef)
  ) {
    throw new Error('Remote sandbox binding mismatch');
  }
  return {
    scopeId,
    workspaceRef: value.workspaceRef,
    imageRef: profile.imageRef,
    ...(profile.credentialRef ? { credentialRef: profile.credentialRef } : {}),
  };
}

/** Cancel a non-cooperative operation without delaying the allocation stop. */
export function whileActive<T>(
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return run();
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Allocate once, run scoped work, then await authoritative teardown before returning. */
export async function withScopedSandbox<P extends SandboxProfileBase, T>(
  input: WorkerInput,
  profile: P,
  host: ScopedSandboxHost<P>,
  run: (
    handle: RemoteSandboxHandle,
    signal: AbortSignal,
    scopedInput: WorkerInput,
  ) => Promise<T>,
): Promise<T> {
  if (
    input.job.workspace.mode === 'read-only' &&
    profile.workspaceMode !== 'read-only'
  ) {
    throw new Error(
      'Read-only job cannot run with a read-write sandbox profile',
    );
  }
  const scopeId = remoteScopeId(input);
  const startedAt = Date.now();
  const remaining = Math.min(profile.timeoutMs, input.deadline - startedAt);
  if (!boundedPositiveInt(remaining, maxSandboxTimeoutMs))
    throw new Error('Remote attempt expired');
  const deadline = startedAt + remaining;
  const signal = AbortSignal.any([
    input.signal,
    AbortSignal.timeout(remaining),
  ]);
  const scopedInput = { ...input, deadline, signal };
  const authority = () =>
    assertSandboxAuthority(scopedInput, profile, host, signal);
  await whileActive(signal, authority);
  const binding = validateBinding(
    await whileActive(signal, () => host.prepare(scopedInput, profile)),
    profile,
    scopeId,
  );
  await whileActive(signal, authority);
  const timeoutMs = deadline - Date.now();
  if (timeoutMs <= 0) throw new Error('Remote attempt expired');
  // Start must reconcile uncertain dispatch internally. Await it even on abort
  // so a late successful allocation is still stopped by this attempt.
  const handle = await host.backend.start({
    ...binding,
    idempotencyKey: scopeId,
    timeoutMs,
  });
  if (
    !exactKeys(handle, ['id', 'scopeId']) ||
    !identifier(handle.id) ||
    handle.scopeId !== scopeId
  ) {
    // A foreign/malformed handle cannot be used even for destructive cleanup.
    throw new Error(
      'Remote sandbox handle mismatch; backend must reconcile dispatch',
    );
  }
  try {
    await whileActive(signal, authority);
    if (
      (await whileActive(signal, () => host.backend.status(handle))) !==
      'running'
    )
      throw new Error('Remote sandbox not running');
    await whileActive(signal, authority);
    const result = await whileActive(signal, () =>
      run(handle, signal, scopedInput),
    );
    await whileActive(signal, authority);
    return result;
  } finally {
    await host.backend.stop(handle);
    signal.throwIfAborted();
  }
}

/** Allocate once, run scoped work, then await authoritative teardown before returning. */
export async function withRemoteSandbox<T>(
  input: WorkerInput,
  profile: RemoteSandboxProfile,
  host: RemoteSandboxHost,
  run: (
    handle: RemoteSandboxHandle,
    signal: AbortSignal,
    scopedInput: WorkerInput,
  ) => Promise<T>,
): Promise<T> {
  return withScopedSandbox(input, profile, host, run);
}
