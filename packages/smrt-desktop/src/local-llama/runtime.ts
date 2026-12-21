import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import type {
  LocalInferenceAvailability,
  LocalInferenceReadiness,
  LocalInferenceReason,
  LocalTextProvider,
  LocalTextRequest,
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
  type QualifiedLlamaSettings,
  qualifiedLlamaSettings,
} from './qualification.js';
import {
  type LlamaAccelerator,
  selectLlamaRuntimeArchive,
} from './runtime-archives.js';
import { chat, type LlamaEndpoint, proveReadiness } from './transport.js';

export interface ManagedLlamaSelection {
  /** Existing callers without a model keep their Qwen4 binding. New hosts
   * use DEFAULT_LLAMA_MODEL_PACK.target.id for the lightweight candidate. */
  modelId?: string;
  /** Explicit accelerator choice; legacy managed runtimes use Metal. */
  accelerator?: 'metal' | LlamaAccelerator;
}

export interface ManagedLlamaOptions extends ManagedLlamaSelection {
  /** Sidecar-owned model bank with this exact compiled pack registered. */
  bank: Pick<ModelBank, 'resolveInstalled'>;
  /** Trusted, absolute path to the extracted pinned release directory. */
  binaryDirectory: string;
}

export interface ManagedLlamaProvider extends LocalTextProvider {
  start(signal?: AbortSignal): Promise<LocalInferenceAvailability>;
  stop(): Promise<void>;
}

interface RuntimeConfig {
  pack: ModelPackManifest;
  release?: RuntimeRelease;
  qualify: () => QualifiedLlamaSettings | LocalInferenceReason;
  startupMs: number;
}

interface Run {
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
      qualify: () => qualifiedLlamaSettings(pack),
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

// One managed model allocation per sidecar, even if a host creates two handles.
let activeRuntime: LlamaRuntime | undefined;

export class LlamaRuntime implements ManagedLlamaProvider {
  readonly target;
  private run?: Run;
  private readiness: LocalInferenceReadiness = UNAVAILABLE;

  constructor(
    private readonly options: ManagedLlamaOptions,
    private readonly config: RuntimeConfig = configuredLlamaRuntime(options),
  ) {
    this.target = config.pack.target;
  }

  private availability(
    readiness: LocalInferenceReadiness,
  ): LocalInferenceAvailability {
    return { target: this.target, readiness: { ...readiness } };
  }

  private qualification(): QualifiedLlamaSettings | LocalInferenceReason {
    try {
      return this.config.qualify();
    } catch {
      return 'runtime-unavailable';
    }
  }

  async status(): Promise<LocalInferenceAvailability> {
    if (this.run?.endpoint && !this.run.stopping) {
      return this.availability(this.readiness);
    }
    const qualification = this.qualification();
    if (typeof qualification === 'string') {
      return this.availability({
        state:
          qualification === 'runtime-unavailable'
            ? 'unavailable'
            : 'incompatible',
        reason: qualification,
      });
    }
    return this.availability(this.readiness);
  }

  async start(signal?: AbortSignal): Promise<LocalInferenceAvailability> {
    if (signal?.aborted) {
      return this.availability({ state: 'cancelled', reason: 'interrupted' });
    }
    if (this.run) {
      if (!this.run.stopping) return this.run.starting;
      await this.stop();
      return this.start(signal);
    }
    const qualification = this.qualification();
    if (typeof qualification === 'string') return this.status();
    if (activeRuntime) return this.availability(UNAVAILABLE);

    const active: Run = {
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
    qualification: QualifiedLlamaSettings,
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
      if (!model) throw new Error('Invalid local inference shard paths.');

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
        '--no-mmproj',
        '--no-slots',
        '--device',
        qualification.device,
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
    const run = this.run;
    if (!run?.endpoint || run.stopping || input.signal?.aborted) {
      throw new Error('Local inference is unavailable.');
    }
    if (
      !Number.isSafeInteger(input.maxOutputTokens) ||
      input.maxOutputTokens < 1 ||
      input.maxOutputTokens > 1024 ||
      Buffer.byteLength(input.prompt) + Buffer.byteLength(input.system) >
        16 * 1024
    ) {
      throw new Error('Local inference request exceeds its limits.');
    }
    if (run.completing) throw new Error('Local inference is busy.');
    run.completing = true;
    try {
      return await chat(
        run.endpoint,
        input,
        AbortSignal.any([
          run.controller.signal,
          AbortSignal.timeout(60_000),
          ...(input.signal ? [input.signal] : []),
        ]),
      );
    } catch {
      throw new Error('Local inference did not complete.');
    } finally {
      run.completing = false;
    }
  }
}
