import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import {
  type LocalChatReply,
  type LocalChatRequest,
  LocalContextExceededError,
  LocalIncompleteReplyError,
  type LocalInferenceAvailability,
  type LocalInferenceReadiness,
  type LocalInferenceReason,
  type LocalTextProvider,
  type LocalTextRequest,
} from '../local-inference/index.js';
import type { ModelBank, ModelPackManifest } from '../model-bank/index.js';
import {
  LLAMA_DARWIN_ARM64_RELEASE,
  LLAMA_LINUX_X64_CUDA_RELEASE,
  LLAMA_LINUX_X64_VULKAN_RELEASE,
  llamaModelPack,
  QWEN4_MODEL_PACK,
} from './pins.js';
import {
  type RuntimeRelease,
  supervise,
  verifiedFirstShard,
  verifyRuntimeFiles,
} from './process.js';
import {
  type LlamaHostSettings,
  type QualificationScope,
  qualifiedLlamaSettings,
} from './qualification.js';
import {
  type LlamaAccelerator,
  selectLlamaRuntimeArchive,
} from './runtime-archives.js';
import {
  chat,
  type LlamaEndpoint,
  proveReadiness,
  toolChat,
} from './transport.js';

/**
 * A long reply on a slow computer. The person can stop it sooner. Below the 15
 * minutes after which chat takes an unanswered message for abandoned.
 */
const REPLY_MS = 10 * 60_000;

export interface ManagedLlamaSelection {
  /** Existing callers without a model keep their Qwen4 binding. New hosts
   * use DEFAULT_LLAMA_MODEL_PACK.target.id for the lightweight candidate. */
  modelId?: string;
  /** Explicit accelerator choice; the managed runtime on a Mac uses Metal. */
  accelerator?: 'metal' | LlamaAccelerator;
}

export interface ManagedLlamaOptions extends ManagedLlamaSelection {
  /** Sidecar-owned model bank with this exact compiled pack registered. */
  bank: Pick<ModelBank, 'resolveInstalled'>;
  /** Trusted, absolute path to the extracted pinned release directory. */
  binaryDirectory: string;
}

export interface ManagedLlamaProvider extends LocalTextProvider {
  chat(input: LocalChatRequest): Promise<LocalChatReply>;
  start(
    signal?: AbortSignal,
    vision?: boolean,
  ): Promise<LocalInferenceAvailability>;
  stop(): Promise<void>;
}

interface RuntimeConfig {
  pack: ModelPackManifest;
  /** Absent where no verified runtime files are pinned for the choice. */
  release?: RuntimeRelease;
  /** Without a scope, the strict `start` check (available-memory floor). */
  qualify: (
    scope?: QualificationScope,
    vision?: boolean,
  ) => LlamaHostSettings | LocalInferenceReason;
  startupMs: number;
}

interface Run {
  vision: boolean;
  controller: AbortController;
  starting: Promise<LocalInferenceAvailability>;
  endpoint?: LlamaEndpoint;
  child?: ChildProcess;
  closed?: Promise<void>;
  stopping: boolean;
  completing: boolean;
}

export function configuredLlamaRuntime(
  selection: ManagedLlamaSelection,
): RuntimeConfig {
  const pack = llamaModelPack(selection.modelId ?? QWEN4_MODEL_PACK.target.id);
  const accelerator = selection.accelerator ?? 'metal';
  if (accelerator === 'metal') {
    return {
      pack,
      release: LLAMA_DARWIN_ARM64_RELEASE,
      qualify: (scope = 'start', vision) =>
        qualifiedLlamaSettings(pack, scope, vision),
      startupMs: 180_000,
    };
  }
  const candidate = selectLlamaRuntimeArchive(
    process.platform,
    process.arch,
    accelerator,
  );
  const linuxReleases = {
    cuda: LLAMA_LINUX_X64_CUDA_RELEASE,
    vulkan: LLAMA_LINUX_X64_VULKAN_RELEASE,
  };
  const release =
    process.platform === 'linux' && process.arch === 'x64'
      ? linuxReleases[accelerator]
      : undefined;
  return {
    pack,
    release,
    startupMs: 180_000,
    qualify: () => {
      if (
        !candidate ||
        !pack.requirements.platforms?.includes(process.platform) ||
        !pack.requirements.architectures?.includes(process.arch)
      )
        return 'unsupported-platform';
      if (totalmem() < pack.requirements.minimumMemoryBytes)
        return 'insufficient-memory';
      // Linux requires measured GPU/driver identity, memory and offline proof;
      // Windows additionally needs a qualified private transport. Archive
      // verification alone cannot qualify either runtime.
      return 'runtime-unavailable';
    },
  };
}

const UNAVAILABLE = {
  state: 'unavailable',
  reason: 'runtime-unavailable',
} as const;
const FAILED = {
  state: 'failed',
  reason: 'runtime-unavailable',
} as const;

/**
 * A refused check. Low available memory is transient (`unavailable`); a
 * platform or total-memory refusal is permanent (`incompatible`); a missing
 * runtime keeps `runtime-unavailable`.
 */
export function blockedReadiness(
  reason: LocalInferenceReason,
  transient = false,
): LocalInferenceReadiness {
  if (reason === 'runtime-unavailable' || transient)
    return { state: 'unavailable', reason };
  return { state: 'incompatible', reason };
}

// One managed model allocation per sidecar, even if a host creates two handles.
let activeRuntime: LlamaRuntime | undefined;

export class LlamaRuntime implements ManagedLlamaProvider {
  readonly target;
  private run?: Run;
  private stops = 0;
  private readiness: LocalInferenceReadiness = UNAVAILABLE;

  constructor(
    private readonly options: ManagedLlamaOptions,
    private readonly config: RuntimeConfig = configuredLlamaRuntime(options),
  ) {
    this.target = config.pack.target;
  }

  private get projectorIndex(): number {
    return this.config.pack.files.findIndex(
      (file) => file.name === 'mmproj-F16.gguf',
    );
  }

  get vision(): boolean {
    return (
      this.projectorIndex > 0 &&
      typeof this.qualification('host', true) !== 'string'
    );
  }

  /** What the model is, or would be, started with on this computer. */
  contextTokens(): number | undefined {
    const settings = this.qualification('host');
    return typeof settings === 'string' ? undefined : settings.contextTokens;
  }

  private availability(
    readiness: LocalInferenceReadiness,
  ): LocalInferenceAvailability {
    return { target: this.target, readiness: { ...readiness } };
  }

  private qualification(
    scope: QualificationScope,
    vision = false,
  ): LlamaHostSettings | LocalInferenceReason {
    try {
      return this.config.qualify(scope, vision);
    } catch {
      return 'runtime-unavailable';
    }
  }

  // Status uses the static host check only: the available-memory floor is a
  // start-time gate, and a loaded model itself consumes that memory, so a
  // status poll must never turn an installed or running model unavailable.
  async status(): Promise<LocalInferenceAvailability> {
    if (this.run?.endpoint && !this.run.stopping) {
      return this.availability(this.readiness);
    }
    const qualification = this.qualification('host');
    if (typeof qualification === 'string') {
      return this.availability(blockedReadiness(qualification));
    }
    return this.availability(this.readiness);
  }

  async start(
    signal?: AbortSignal,
    vision = false,
  ): Promise<LocalInferenceAvailability> {
    if (signal?.aborted) {
      return this.availability({ state: 'cancelled', reason: 'interrupted' });
    }
    if (vision && this.projectorIndex <= 0)
      return this.availability({
        state: 'incompatible',
        reason: 'unsupported-backend',
      });
    if (this.run) {
      if (!this.run.stopping) {
        if (this.run.vision === vision) return this.run.starting;
        // Change modes only between answers and never hold two allocations.
        if (this.run.completing || !this.run.endpoint)
          return this.availability(UNAVAILABLE);
      }
      const stops = this.stops;
      await this.stopRun();
      if (stops !== this.stops) return this.availability(UNAVAILABLE);
      return this.start(signal, vision);
    }
    const host = this.qualification('host', vision);
    if (typeof host === 'string') {
      return this.availability(blockedReadiness(host));
    }
    // Starting allocates the model, so the available-memory floor applies
    // here; past the static check it is the only one that can still refuse.
    const qualification = this.qualification('start', vision);
    if (typeof qualification === 'string') {
      return this.availability(blockedReadiness(qualification, true));
    }
    if (activeRuntime) return this.availability(UNAVAILABLE);

    const active: Run = {
      vision,
      controller: new AbortController(),
      stopping: false,
      completing: false,
      starting: Promise.resolve(this.availability(UNAVAILABLE)),
    };
    this.run = active;
    activeRuntime = this;
    this.readiness = UNAVAILABLE;
    active.starting = this.launch(active, qualification, signal);
    return active.starting;
  }

  private async launch(
    run: Run,
    qualification: LlamaHostSettings,
    caller?: AbortSignal,
  ): Promise<LocalInferenceAvailability> {
    const signal = AbortSignal.any([
      run.controller.signal,
      AbortSignal.timeout(this.config.startupMs),
      ...(caller ? [caller] : []),
    ]);
    let directory: string | undefined;
    let readiness: LocalInferenceReadiness;
    try {
      const { pack, release } = this.config;
      if (!release) throw new Error('Local inference runtime is unavailable.');
      // A missing or altered runtime refuses before the pack is touched;
      // the files are verified again as they are staged below.
      await verifyRuntimeFiles(this.options.binaryDirectory, release, signal);
      const installed = await this.options.bank.resolveInstalled(
        pack.target.id,
        {
          expected: pack,
          signal,
        },
      );
      signal.throwIfAborted();
      if (!installed) {
        this.release(run);
        this.readiness = { state: 'not-installed' };
        return this.availability(this.readiness);
      }
      const model = await verifiedFirstShard(
        installed,
        pack.files.map((file) => file.name),
      );
      // verifiedFirstShard checks every path against the ordered manifest.
      const projector = run.vision ? installed[this.projectorIndex] : undefined;
      if (!model || (run.vision && !projector))
        throw new Error('Invalid local inference shard paths.');

      directory = await mkdtemp(join(tmpdir(), 'smrt-llama-'));
      const socketPath = join(directory, 'server.sock');
      const apiKey = randomBytes(32).toString('hex');
      const keyFile = join(directory, 'key');
      await verifyRuntimeFiles(
        this.options.binaryDirectory,
        release,
        signal,
        directory,
      );
      const executable = join(directory, release.executable);
      await writeFile(keyFile, apiKey, { mode: 0o600, flag: 'wx', signal });
      signal.throwIfAborted();
      const child = supervise(directory, executable, [
        '--model',
        model,
        '--alias',
        this.target.id,
        '--host',
        socketPath,
        '--api-key-file',
        keyFile,
        '--offline',
        '--no-webui',
        '--no-ui-mcp-proxy',
        ...(projector ? ['--mmproj', projector] : ['--no-mmproj']),
        '--no-slots',
        // Without a measured device, llama.cpp picks one (Metal on Apple silicon).
        ...(qualification.device ? ['--device', qualification.device] : []),
        '--n-gpu-layers',
        'all',
        '--fit',
        'off',
        '--ctx-size',
        String(qualification.contextTokens),
        '--parallel',
        '1',
        '--cache-ram',
        '0',
        '--no-context-shift',
        '--reasoning',
        'off',
      ]);
      run.child = child;
      child.on('error', () => run.controller.abort());
      run.closed = new Promise<void>((resolve) => {
        child.once('close', () => {
          run.controller.abort();
          if (this.run === run && run.endpoint && !run.stopping) {
            this.release(run);
            this.readiness = FAILED;
          }
          resolve();
        });
      });
      const endpoint = { socketPath, apiKey, model: this.target.id };
      await proveReadiness(
        endpoint,
        model,
        qualification.contextTokens,
        signal,
        run.vision,
      );
      signal.throwIfAborted();
      run.endpoint = endpoint;
      this.readiness = { state: 'ready' };
      return this.availability(this.readiness);
    } catch {
      readiness =
        caller?.aborted || run.stopping
          ? { state: 'cancelled', reason: 'interrupted' }
          : FAILED;
    }
    await this.reap(run);
    if (directory) {
      // A spawn error may prevent the watchdog from owning cleanup.
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
    if (this.run === run) {
      this.release(run);
      this.readiness = run.stopping ? UNAVAILABLE : readiness;
    }
    return this.availability(readiness);
  }

  private release(run: Run): void {
    if (this.run !== run) return;
    this.run = undefined;
    activeRuntime = undefined;
  }

  private async reap(run: Run): Promise<void> {
    run.child?.stdin?.end();
    await run.closed;
  }

  async stop(): Promise<void> {
    this.stops++;
    await this.stopRun();
  }

  private async stopRun(): Promise<void> {
    const run = this.run;
    if (!run) return;
    run.stopping = true;
    this.readiness = UNAVAILABLE;
    run.controller.abort();
    await run.starting;
    await this.reap(run);
    this.release(run);
  }

  async complete(input: LocalTextRequest): Promise<{ text: string }> {
    this.assertRequest(
      input,
      Buffer.byteLength(input.prompt) + Buffer.byteLength(input.system) <=
        16 * 1024,
    );
    return this.exclusive(input.signal, REPLY_MS, (endpoint, signal) =>
      chat(endpoint, input, signal),
    );
  }

  /** The model's context is the real limit; this only bounds the request. */
  async chat(input: LocalChatRequest): Promise<LocalChatReply> {
    if (
      input.image !== undefined &&
      (!this.run?.vision || input.messages.at(-1)?.role !== 'user')
    )
      throw new Error('Local inference cannot accept this image.');
    this.assertRequest(
      input,
      input.messages.length > 0 &&
        input.messages.every(
          (message) => typeof message.content === 'string',
        ) &&
        input.tools.length <= 128 &&
        Buffer.byteLength(JSON.stringify([input.messages, input.tools])) <=
          256 * 1024,
    );
    return this.exclusive(input.signal, REPLY_MS, (endpoint, signal) =>
      toolChat(endpoint, input, signal),
    );
  }

  private assertRequest(
    input: { maxOutputTokens: number; signal?: AbortSignal },
    withinSize: boolean,
  ): void {
    if (!this.run?.endpoint || this.run.stopping || input.signal?.aborted)
      throw new Error('Local inference is unavailable.');
    if (
      !Number.isSafeInteger(input.maxOutputTokens) ||
      input.maxOutputTokens < 1 ||
      input.maxOutputTokens > 4096 ||
      !withinSize
    )
      throw new Error('Local inference request exceeds its limits.');
  }

  /** One answer at a time, ended by the caller, the timeout or a stop. */
  private async exclusive<T>(
    caller: AbortSignal | undefined,
    timeoutMs: number,
    ask: (endpoint: LlamaEndpoint, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const run = this.run;
    if (!run?.endpoint) throw new Error('Local inference is unavailable.');
    if (run.completing) throw new Error('Local inference is busy.');
    run.completing = true;
    try {
      return await ask(
        run.endpoint,
        AbortSignal.any([
          run.controller.signal,
          AbortSignal.timeout(timeoutMs),
          ...(caller ? [caller] : []),
        ]),
      );
    } catch (error) {
      if (
        error instanceof LocalContextExceededError ||
        error instanceof LocalIncompleteReplyError
      )
        throw error;
      throw new Error('Local inference did not complete.');
    } finally {
      run.completing = false;
    }
  }
}
