import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { curateCatalog } from '../model-bank/catalog.js';
import type { ModelBank, ModelPackManifest } from '../model-bank/index.js';
import { estimateLocalModelMemory } from './fit.js';
import {
  bindManagedInference,
  checkManagedLlamaRuntime,
  createManagedLlamaProvider,
  createOnDemandLlamaProvider,
  DEFAULT_LLAMA_MODEL_PACK,
} from './index.js';
import { withOnDemandStart } from './on-demand.js';
import { LLAMA_DARWIN_ARM64_RELEASE, QWEN4_MODEL_PACK } from './pins.js';
import { checkHost, type QualificationScope } from './qualification.js';
import * as runtime from './runtime.js';
import { LlamaRuntime } from './runtime.js';

const profile = {
  device: 'MTL0',
  contextTokens: 4096,
  minimumMemoryBytes: 64 * 1024 ** 3,
  minimumAvailableMemoryBytes: 40 * 1024 ** 3,
  verdict: 'comfortable' as const,
  verified: true,
};

const input = {
  system: 'Answer from Help.',
  prompt: 'Settings?',
  maxOutputTokens: 5,
};

const fakeServer = `
const { createServer } = require('node:http');
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const value = (flag) => args[args.indexOf(flag) + 1];
const model = value('--model');
const behavior = readFileSync(model, 'utf8');
const alias = value('--alias');
const secret = readFileSync(value('--api-key-file'), 'utf8');
const socket = value('--host');
if (behavior === 'ignores-stop') process.on('SIGTERM', () => {});
writeFileSync(model + '.state', JSON.stringify({ pid: process.pid, socket, args }));
if (behavior === 'stalled' || behavior === 'ignores-stop') {
  setInterval(() => {}, 1000);
} else {
  createServer(async (req, res) => {
    const output = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== 'Bearer ' + secret) return output({}, 401);
    if (req.url === '/health') return output({ status: 'ok' });
    if (req.url === '/props') return output({
      model_alias: alias,
      model_path: behavior === 'wrong-model' ? '/other.gguf' : model,
      is_sleeping: behavior === 'sleeping',
      total_slots: Number(value('--parallel')),
      default_generation_settings: { n_ctx: Number(value('--ctx-size')) },
      modalities: { vision: behavior !== 'no-vision' && args.includes('--mmproj'), video: args.includes('--mmproj'), audio: false },
    });
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return output({}, 404);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString());
    const prompt = input.messages[1].content;
    if (Array.isArray(prompt)) writeFileSync(model + '.request', JSON.stringify(input));
    if (prompt === 'Too long') return output({ error: { code: 400, type: 'exceed_context_size_error' } }, 400);
    if (input.tools) {
      writeFileSync(model + '.request', JSON.stringify(input));
      const call = { id: 'call-1', type: 'function', function: { name: 'customers_read', arguments: '{"limit":5}' } };
      return output({
        model: input.model,
        choices: [{
          finish_reason: prompt === 'Cut call' ? 'length' : 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: prompt === 'Same ids' ? [call, call] : prompt === 'Bad call' ? [{ ...call, function: { name: 7 } }] : [call],
          },
        }],
      });
    }
    if (prompt === 'Crash') process.exit(2);
    if (prompt === 'Hang') {
      res.on('close', () => writeFileSync(model + '.cancelled', 'cancelled'));
      writeFileSync(model + '.waiting', 'waiting');
      return;
    }
    if (behavior === 'bad-probe') return output({ choices: [] });
    output({
      model: input.model,
      choices: [{
        finish_reason: prompt === 'Truncated' ? 'length' : 'stop',
        message: { role: 'assistant', content: prompt === 'Say ready.' ? 'Ready.' : 'Open Settings.' },
      }],
    });
  }).listen(socket);
}
`;

async function fixture(
  behavior = 'normal',
  startupMs = 5_000,
  qualify: (
    scope?: QualificationScope,
    vision?: boolean,
  ) =>
    | Omit<typeof profile, 'device'>
    | 'insufficient-memory'
    | 'memory-unreadable' = () => profile,
  pack: ModelPackManifest = QWEN4_MODEL_PACK,
) {
  const root = await realpath(await mkdtemp('/tmp/smrt-llama-fixture-'));
  const binary = join(root, 'test-server');
  const source = `#!${process.execPath}\n${fakeServer}`;
  await writeFile(binary, source);
  const paths = pack.files.map((file) => join(root, file.name));
  await writeFile(paths[0], behavior);
  await writeFile(paths[1], 'trusted shard 2');

  const resolveInstalled = vi.fn<ModelBank['resolveInstalled']>(
    async () => paths,
  );
  const options = { bank: { resolveInstalled }, binaryDirectory: root };
  const config = {
    pack,
    release: {
      executable: 'test-server',
      files: {
        'test-server': createHash('sha256').update(source).digest('hex'),
      },
    },
    qualify,
    startupMs,
  };
  const provider = new LlamaRuntime(options, config);
  cleanup.push(async () => {
    await provider.stop();
    await rm(root, { recursive: true, force: true });
  });
  return {
    options,
    config,
    paths,
    binary,
    resolveInstalled,
    provider,
    async workerState(): Promise<{
      pid: number;
      socket: string;
      args: string[];
    }> {
      return JSON.parse(await readFile(`${paths[0]}.state`, 'utf8'));
    },
  };
}

const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const remove of cleanup.splice(0)) await remove();
});

describe('pinned managed llama.cpp', () => {
  const photo = {
    messages: [
      { role: 'system', content: 'Transcribe.' },
      { role: 'user', content: 'What is written?' },
    ],
    image: { mimeType: 'image/jpeg', bytes: Uint8Array.of(255, 216, 255, 217) },
    tools: [],
    schema: { type: 'object' },
    maxOutputTokens: 256,
  } as const;
  const available = async () => ({ state: 'ready' as const });

  it('restarts with the verified projector for a photo, then returns to text only', async () => {
    const { provider, paths, workerState, resolveInstalled } = await fixture(
      'normal',
      5_000,
      undefined,
      DEFAULT_LLAMA_MODEL_PACK,
    );
    const local = withOnDemandStart(provider, available);
    expect(local.vision).toBe(true);
    expect(resolveInstalled).not.toHaveBeenCalled();
    await local.complete(input);
    const text = await workerState();
    expect(text.args).toContain('--no-mmproj');
    await expect(local.chat(photo)).resolves.toMatchObject({
      text: 'Open Settings.',
    });
    const vision = await workerState();
    expect(vision.args[vision.args.indexOf('--mmproj') + 1]).toBe(paths[1]);
    expect(vision.args).not.toContain('--no-mmproj');
    await expect(stat(text.socket)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(resolveInstalled).toHaveBeenLastCalledWith(provider.target.id, {
      expected: DEFAULT_LLAMA_MODEL_PACK,
      signal: expect.any(AbortSignal),
    });
    const sent = JSON.parse(await readFile(`${paths[0]}.request`, 'utf8'));
    expect(sent.messages).toEqual([
      photo.messages[0],
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What is written?' },
          {
            type: 'image_url',
            image_url: { url: 'data:image/jpeg;base64,/9j/2Q==' },
          },
        ],
      },
    ]);
    expect(sent.response_format.json_schema.schema).toEqual(photo.schema);
    await local.chat(photo);
    expect((await workerState()).pid).toBe(vision.pid);
    await local.complete(input);
    expect((await workerState()).args).toContain('--no-mmproj');
  });

  it('honors a stop requested during a switch to vision', async () => {
    const { provider, resolveInstalled } = await fixture(
      'normal',
      5_000,
      undefined,
      DEFAULT_LLAMA_MODEL_PACK,
    );
    expect((await provider.start()).readiness.state).toBe('ready');
    const switching = provider.start(undefined, true);
    await provider.stop();
    expect((await switching).readiness.state).toBe('unavailable');
    expect(resolveInstalled).toHaveBeenCalledOnce();
  });

  it('refuses a photo without an eligible projector or sufficient memory', async () => {
    const text = await fixture();
    const local = withOnDemandStart(text.provider, available);
    expect(local.vision).toBe(false);
    await expect(local.chat(photo)).rejects.toThrow('cannot accept');
    expect(text.resolveInstalled).not.toHaveBeenCalled();
    const low = await fixture(
      'normal',
      5_000,
      (scope, vision) =>
        vision && scope === 'start' ? 'insufficient-memory' : profile,
      DEFAULT_LLAMA_MODEL_PACK,
    );
    await expect(
      withOnDemandStart(low.provider, available).chat(photo),
    ).rejects.toThrow('unavailable');
    expect(low.resolveInstalled).not.toHaveBeenCalled();
  });

  it('rejects missing projector paths and workers with no vision capability', async () => {
    const { provider, paths, resolveInstalled } = await fixture(
      'no-vision',
      5_000,
      undefined,
      DEFAULT_LLAMA_MODEL_PACK,
    );
    const local = withOnDemandStart(provider, available);
    resolveInstalled.mockResolvedValueOnce([paths[0]]);
    await expect(local.chat(photo)).rejects.toThrow('unavailable');
    await expect(local.chat(photo)).rejects.toThrow('unavailable');
    await expect(stat(`${paths[0]}.request`)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('rejects remote content, oversized and mislabeled images and non-user turns', async () => {
    const { provider, paths } = await fixture(
      'normal',
      5_000,
      undefined,
      DEFAULT_LLAMA_MODEL_PACK,
    );
    const local = withOnDemandStart(provider, available);
    const tooBig = new Uint8Array(512 * 1024 + 1);
    tooBig.set(photo.image.bytes);
    await expect(
      local.chat({ ...photo, image: { ...photo.image, bytes: tooBig } }),
    ).rejects.toThrow();
    await expect(
      local.chat({
        ...photo,
        image: { ...photo.image, mimeType: 'image/png' },
      }),
    ).rejects.toThrow();
    await expect(
      local.chat({ ...photo, messages: [photo.messages[0]] }),
    ).rejects.toThrow();
    await expect(
      local.chat({
        ...photo,
        messages: [
          photo.messages[0],
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: { url: 'https://example.invalid/photo' },
              },
            ] as unknown as string,
          },
        ],
      }),
    ).rejects.toThrow();
    await expect(stat(`${paths[0]}.request`)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('returns tool calls and sends their results back', async () => {
    const { provider, paths } = await fixture();
    await provider.start();
    const tools = [{ name: 'customers_read', description: 'List customers' }];
    const ask = (content: string) =>
      provider.chat({
        messages: [
          { role: 'system', content: 's' },
          { role: 'user', content },
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'a', name: 'customers_read', arguments: '{}' }],
          },
          { role: 'tool', toolCallId: 'a', content: '[]' },
        ],
        tools,
        maxOutputTokens: 1024,
      });
    await expect(ask('Who?')).resolves.toEqual({
      text: '',
      toolCalls: [
        { id: 'call-1', name: 'customers_read', arguments: '{"limit":5}' },
      ],
    });
    const sent = JSON.parse(await readFile(`${paths[0]}.request`, 'utf8'));
    expect(sent.messages.slice(2)).toEqual([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'a',
            type: 'function',
            function: { name: 'customers_read', arguments: '{}' },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'a', content: '[]' },
    ]);
    expect(sent.tools).toEqual([
      {
        type: 'function',
        function: {
          ...tools[0],
          parameters: { type: 'object', properties: {} },
        },
      },
    ]);
    // A call cut off at the output limit, or not well formed, never runs.
    await expect(ask('Cut call')).rejects.toMatchObject({
      code: 'incomplete-reply',
    });
    for (const bad of ['Same ids', 'Bad call'])
      await expect(ask(bad)).rejects.toThrow('did not complete');
    await expect(ask('Too long')).rejects.toMatchObject({
      code: 'context-exceeded',
    });
    await expect(ask('x'.repeat(256 * 1024))).rejects.toThrow('limits');
    await expect(ask('Who?')).resolves.toMatchObject({ text: '' });
  });

  it('pins the optional exact two-shard artifact and a platform release', () => {
    const bankCatalog = curateCatalog({
      version: 1,
      packs: [QWEN4_MODEL_PACK],
    });
    expect(bankCatalog.get(QWEN4_MODEL_PACK.target.id)?.expectedBytes).toBe(
      35_184_587_040,
    );
    expect(QWEN4_MODEL_PACK.files.map((file) => file.url)).toEqual(
      QWEN4_MODEL_PACK.files.map(
        (file) =>
          `https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/${QWEN4_MODEL_PACK.revision}/UD-Q4_K_M/${file.name}`,
      ),
    );
    expect(Object.isFrozen(QWEN4_MODEL_PACK.files[1])).toBe(true);
    expect(Object.keys(LLAMA_DARWIN_ARM64_RELEASE.files)).toHaveLength(11);
  });

  // Was "refuses all public activation without qualification": no allowlist
  // remains, so activation is refused by the missing runtime and the fit.
  it('refuses all public activation without a runtime and blocks too-large packs', async () => {
    const resolveInstalled = vi.fn();
    const provider = createManagedLlamaProvider({
      bank: { resolveInstalled },
      binaryDirectory: '/does/not/exist',
    });
    expect((await provider.start()).readiness.state).not.toBe('ready');
    await expect(provider.complete(input)).rejects.toThrow('unavailable');
    expect(resolveInstalled).not.toHaveBeenCalled();
    expect(await checkManagedLlamaRuntime('/does/not/exist')).not.toBe('ready');
    const measured = new Map([
      [
        'measured-host',
        { device: 'MTL0', contextTokens: 4096, memoryBytes: 64e9 },
      ],
    ]);
    const host = () => 'measured-host';
    const { requiredBytes, availableFloorBytes } = estimateLocalModelMemory(
      35_184_587_040,
      4096,
    );
    expect(checkHost('linux', 'arm64', 100e9, 100e9, host, measured)).toBe(
      'unsupported-platform',
    );
    // Too large for 24 GB in total; short of free memory on 64 GB.
    expect(checkHost('darwin', 'arm64', 24e9, 20e9, host, measured)).toBe(
      'insufficient-memory',
    );
    expect(
      checkHost(
        'darwin',
        'arm64',
        64e9,
        availableFloorBytes - 1,
        host,
        measured,
      ),
    ).toBe('insufficient-memory');
    expect(
      checkHost(
        'darwin',
        'arm64',
        64e9,
        50e9,
        () => 'different-host',
        measured,
      ),
    ).toMatchObject({ verified: false, contextTokens: 32_768 });
    expect(checkHost('darwin', 'arm64', 64e9, 50e9, host, measured)).toEqual({
      device: 'MTL0',
      contextTokens: 4096,
      minimumMemoryBytes: requiredBytes,
      minimumAvailableMemoryBytes: availableFloorBytes,
      verdict: 'tight',
      verified: true,
    });
  });

  it('passes a measured device only; otherwise llama.cpp picks one', async () => {
    const measured = await fixture();
    expect((await measured.provider.start()).readiness.state).toBe('ready');
    const { args } = await measured.workerState();
    expect(
      args.slice(args.indexOf('--device'), args.indexOf('--device') + 2),
    ).toEqual(['--device', 'MTL0']);
    await measured.provider.stop();
    const { device: _device, ...general } = profile;
    const { provider, workerState } = await fixture('normal', 5_000, () => ({
      ...general,
      verified: false,
    }));
    expect((await provider.start()).readiness.state).toBe('ready');
    const state = await workerState();
    expect(state.args).not.toContain('--device');
    expect(state.args).toContain('--n-gpu-layers');
  });

  it('applies the available-memory floor at start, never to a loaded model', async () => {
    let low = false;
    const { provider, resolveInstalled } = await fixture(
      'normal',
      5_000,
      (scope) => (scope !== 'host' && low ? 'insufficient-memory' : profile),
    );
    low = true;
    // Not running and short of memory: status does not flip, start refuses
    // with the distinct transient reason and never touches the bank.
    expect((await provider.status()).readiness).toEqual({
      state: 'unavailable',
      reason: 'runtime-unavailable',
    });
    expect((await provider.start()).readiness).toEqual({
      state: 'unavailable',
      reason: 'insufficient-memory',
    });
    expect(resolveInstalled).not.toHaveBeenCalled();
    await expect(provider.complete(input)).rejects.toThrow('unavailable');
    low = false;
    expect((await provider.start()).readiness.state).toBe('ready');
    // Loaded: the model holds the memory now, so a low reading changes
    // nothing for status, a repeated start or a completion.
    low = true;
    expect((await provider.status()).readiness.state).toBe('ready');
    expect((await provider.start()).readiness.state).toBe('ready');
    await expect(provider.complete(input)).resolves.toEqual({
      text: 'Open Settings.',
    });
    expect(resolveInstalled).toHaveBeenCalledOnce();
  });

  it('refuses to start when available memory cannot be read, naming why', async () => {
    const { provider, resolveInstalled } = await fixture(
      'normal',
      5_000,
      (scope) => (scope === 'host' ? profile : 'memory-unreadable'),
    );
    expect((await provider.start()).readiness).toEqual({
      state: 'unavailable',
      reason: 'memory-unreadable',
    });
    expect(resolveInstalled).not.toHaveBeenCalled();
  });

  it('keeps the total-memory floor on status and start', async () => {
    const { provider, resolveInstalled } = await fixture(
      'normal',
      5_000,
      () => 'insufficient-memory',
    );
    const refused = { state: 'incompatible', reason: 'insufficient-memory' };
    expect((await provider.status()).readiness).toEqual(refused);
    expect((await provider.start()).readiness).toEqual(refused);
    expect(resolveInstalled).not.toHaveBeenCalled();
  });

  it.each([
    'metal',
    'cuda',
    'vulkan',
  ] as const)('keeps the explicitly selected lightweight %s candidate unqualified', async (accelerator) => {
    const resolveInstalled = vi.fn();
    const selection = {
      modelId: DEFAULT_LLAMA_MODEL_PACK.target.id,
      accelerator,
    };
    const options = {
      ...selection,
      bank: { resolveInstalled },
      binaryDirectory: '/does/not/exist',
    };
    const provider = createManagedLlamaProvider(options);
    expect(provider.target).toEqual(DEFAULT_LLAMA_MODEL_PACK.target);
    expect((await provider.start()).readiness.state).not.toBe('ready');
    expect(
      (await createOnDemandLlamaProvider(options).status()).readiness.state,
    ).not.toBe('ready');
    expect(
      await checkManagedLlamaRuntime(options.binaryDirectory, selection),
    ).not.toBe('ready');
    await expect(provider.complete(input)).rejects.toThrow('unavailable');
    expect(resolveInstalled).not.toHaveBeenCalled();
  });

  it('rejects an unknown persisted model selection without substituting a model', async () => {
    const resolveInstalled = vi.fn();
    const options = {
      modelId: 'unknown-model',
      bank: { resolveInstalled },
      binaryDirectory: '/does/not/exist',
    };
    expect(() => createManagedLlamaProvider(options)).toThrow(
      'Unknown managed llama model.',
    );
    expect(() => createOnDemandLlamaProvider(options)).toThrow(
      'Unknown managed llama model.',
    );
    expect(
      await checkManagedLlamaRuntime(options.binaryDirectory, options),
    ).toBe('runtime-unavailable');
    expect(resolveInstalled).not.toHaveBeenCalled();
  });

  it('never accesses the bank on on-demand status or completion without a runtime', async () => {
    const resolveInstalled = vi.fn();
    const provider = createOnDemandLlamaProvider({
      bank: { resolveInstalled },
      binaryDirectory: '/does/not/exist',
    });
    expect((await provider.status()).readiness.state).not.toBe('ready');
    await expect(provider.complete(input)).rejects.toThrow('unavailable');
    expect(resolveInstalled).not.toHaveBeenCalled();
  });

  it('starts and stops the target-bound on-demand provider offline', async () => {
    const { options, config, workerState } = await fixture();
    const host = process.platform;
    if (host !== 'linux' && host !== 'darwin' && host !== 'win32') return;
    // Only replace hardware qualification and release pins. The target
    // factory, file verifier, private transport and watchdog are real.
    const select = vi
      .spyOn(runtime, 'configuredLlamaRuntime')
      .mockReturnValue(config);
    try {
      const provider =
        bindManagedInference(host).createOnDemandLlamaProvider(options);
      try {
        expect((await provider.status()).readiness.state).toBe('ready');
        await expect(workerState()).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(provider.complete(input)).resolves.toEqual({
          text: 'Open Settings.',
        });
        const { socket } = await workerState();
        expect((await stat(socket)).isSocket()).toBe(true);
        await provider.stop();
        await expect(stat(socket)).rejects.toMatchObject({ code: 'ENOENT' });
      } finally {
        await provider.stop();
      }
    } finally {
      select.mockRestore();
    }
  });

  it('checks availability without launching, then starts on the explicit completion', async () => {
    const { provider: runtime, workerState } = await fixture();
    const ready = vi.fn(async () => ({ state: 'ready' as const }));
    const provider = withOnDemandStart(runtime, ready);
    expect((await provider.status()).readiness.state).toBe('ready');
    expect(ready).toHaveBeenCalledOnce();
    expect((await runtime.status()).readiness.state).toBe('unavailable');
    await expect(workerState()).rejects.toMatchObject({ code: 'ENOENT' });
    const cancel = new AbortController();
    cancel.abort();
    await expect(
      provider.complete({ ...input, signal: cancel.signal }),
    ).rejects.toThrow('unavailable');
    await expect(workerState()).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(provider.complete(input)).resolves.toEqual({
      text: 'Open Settings.',
    });
    expect((await runtime.status()).readiness.state).toBe('ready');
    const { socket } = await workerState();
    expect((await stat(socket)).isSocket()).toBe(true);
    await provider.stop();
    await expect(stat(socket)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('starts once from both verified shards, completes, stops and restarts', async () => {
    const { provider, resolveInstalled, workerState } = await fixture();
    expect((await provider.status()).readiness.state).toBe('unavailable');
    const starts = await Promise.all([provider.start(), provider.start()]);
    expect(starts.map((start) => start.readiness.state)).toEqual([
      'ready',
      'ready',
    ]);
    expect(resolveInstalled).toHaveBeenCalledOnce();
    expect(resolveInstalled).toHaveBeenCalledWith(provider.target.id, {
      expected: QWEN4_MODEL_PACK,
      signal: expect.any(AbortSignal),
    });
    const first = await workerState();
    expect((await stat(first.socket)).isSocket()).toBe(true);
    expect((await stat(join(first.socket, '..'))).mode & 0o777).toBe(0o700);
    await expect(provider.complete(input)).resolves.toEqual({
      text: 'Open Settings.',
    });
    await expect(
      provider.complete({ ...input, prompt: 'Truncated' }),
    ).rejects.toMatchObject({ code: 'incomplete-reply' });
    await expect(
      provider.complete({ ...input, maxOutputTokens: 4097 }),
    ).rejects.toThrow('exceeds');
    await provider.stop();
    await expect(stat(first.socket)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(() => process.kill(first.pid, 0)).toThrow();
    expect((await provider.start()).readiness.state).toBe('ready');
    expect((await workerState()).socket).not.toBe(first.socket);
  });

  it('allows exactly one active model allocation in the sidecar', async () => {
    const first = await fixture();
    const second = await fixture();
    const starting = first.provider.start();
    expect((await second.provider.start()).readiness.state).toBe('unavailable');
    expect(second.resolveInstalled).not.toHaveBeenCalled();
    expect((await starting).readiness.state).toBe('ready');
    await first.provider.stop();
    expect((await second.provider.start()).readiness.state).toBe('ready');
  });

  it('rejects a missing or misordered installed shard and altered runtime', async () => {
    const { provider, paths, binary, resolveInstalled, workerState } =
      await fixture();
    resolveInstalled.mockResolvedValueOnce(null);
    expect((await provider.start()).readiness.state).toBe('not-installed');
    resolveInstalled.mockResolvedValueOnce([...paths].reverse());
    expect((await provider.start()).readiness.state).toBe('failed');
    await writeFile(binary, 'malicious replacement');
    expect((await provider.start()).readiness.state).toBe('failed');
    await expect(workerState()).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each([
    'wrong-model',
    'sleeping',
    'bad-probe',
  ])('rejects %s despite healthy socket', async (behavior) => {
    const { provider, workerState } = await fixture(behavior);
    expect((await provider.start()).readiness.state).toBe('failed');
    await expect(stat((await workerState()).socket)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('bounds startup and reaps a worker that ignores graceful stop', async () => {
    const { provider, workerState } = await fixture('ignores-stop', 800);
    // Arm the real deadline only after the child has installed its signal
    // handler, so slow process scheduling cannot prevent that path being tested.
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(deadline.signal);
    const starting = provider.start();
    try {
      expect(timeout).toHaveBeenCalledExactlyOnceWith(800);
    } finally {
      timeout.mockRestore();
    }
    const { pid } = await vi.waitFor(workerState, { timeout: 10_000 });
    expect(() => process.kill(pid, 0)).not.toThrow();
    const signal = AbortSignal.timeout(800);
    signal.addEventListener('abort', () => deadline.abort(signal.reason), {
      once: true,
    });
    expect((await starting).readiness.state).toBe('failed');
    expect(signal.aborted).toBe(true);
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it('cancels verification, cleans up after a crash, and can start again', async () => {
    const { provider, paths, resolveInstalled, workerState } = await fixture();
    const cancel = new AbortController();
    // The runtime files verify first, so cancel once pack verification runs.
    const verifying = Promise.withResolvers<void>();
    resolveInstalled.mockImplementationOnce(async (_targetId, options) => {
      verifying.resolve();
      await new Promise<void>((resolve) =>
        options?.signal?.addEventListener('abort', () => resolve(), {
          once: true,
        }),
      );
      return paths;
    });
    const start = provider.start(cancel.signal);
    await verifying.promise;
    cancel.abort();
    expect((await start).readiness.state).toBe('cancelled');
    expect((await provider.start()).readiness.state).toBe('ready');
    const first = await workerState();
    await expect(
      provider.complete({ ...input, prompt: 'Crash' }),
    ).rejects.toThrow();
    await vi.waitFor(async () =>
      expect((await provider.status()).readiness.state).toBe('failed'),
    );
    await expect(stat(first.socket)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await provider.start()).readiness.state).toBe('ready');
  });

  it('protects an in-flight completion across modes and remains ready after abort', async () => {
    const { provider, paths } = await fixture(
      'normal',
      5_000,
      undefined,
      DEFAULT_LLAMA_MODEL_PACK,
    );
    expect((await provider.start()).readiness.state).toBe('ready');
    const cancel = new AbortController();
    const request = provider.complete({
      ...input,
      prompt: 'Hang',
      signal: cancel.signal,
    });
    const finished = expect(request).rejects.toThrow('did not complete');
    await vi.waitFor(async () =>
      expect(await readFile(`${paths[0]}.waiting`, 'utf8')).toBe('waiting'),
    );
    await expect(provider.complete(input)).rejects.toThrow('busy');
    expect((await provider.start(undefined, true)).readiness.state).toBe(
      'unavailable',
    );
    cancel.abort();
    await finished;
    await vi.waitFor(async () =>
      expect(await readFile(`${paths[0]}.cancelled`, 'utf8')).toBe('cancelled'),
    );
    expect((await provider.status()).readiness.state).toBe('ready');
  });
});

it('reaps the native child after its owning sidecar is killed', async () => {
  const directory = await realpath(await mkdtemp('/tmp/smrt-llama-watchdog-'));
  const marker = join(directory, 'worker');
  const supervisor = fileURLToPath(new URL('./process.ts', import.meta.url));
  const sidecar = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { supervise } from ${JSON.stringify(supervisor)};
       supervise(process.argv[1], process.execPath, [
         '-e',
         "require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);",
         process.argv[2],
       ]);`,
      '--',
      directory,
      marker,
    ],
    { stdio: 'ignore' },
  );
  cleanup.push(async () => {
    sidecar.kill('SIGKILL');
    await rm(directory, { recursive: true, force: true });
  });
  let pid = 0;
  await vi.waitFor(async () => {
    pid = Number(await readFile(marker, 'utf8'));
    expect(pid).toBeGreaterThan(0);
  });
  sidecar.kill('SIGKILL');
  await vi.waitFor(async () => {
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

const nativeBinary = process.env.SMRT_LLAMA_SMOKE_BINARY_DIRECTORY;
const nativeFixtures = process.env.SMRT_LLAMA_SMOKE_FIXTURE_DIRECTORY;

it.skipIf(!nativeBinary || !nativeFixtures)(
  'loads two real GGUF shards and completes with the pinned Metal server',
  async () => {
    const root = await realpath(nativeFixtures as string);
    const paths = [
      join(root, 'testpack-00001-of-00002.gguf'),
      join(root, 'testpack-00002-of-00002.gguf'),
    ];
    const digests = [
      '986b81478f0dc908f38538450cbe53d7df2eb2b755952d08951fa248765d09f9',
      'a52931a1cf784710ce4821f1913d285e72db773531e031e2a888678cce274059',
    ];
    for (const [index, path] of paths.entries()) {
      expect(
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      ).toBe(digests[index]);
    }
    const provider = new LlamaRuntime(
      {
        bank: { resolveInstalled: async () => paths },
        binaryDirectory: nativeBinary as string,
      },
      {
        pack: {
          ...QWEN4_MODEL_PACK,
          files: QWEN4_MODEL_PACK.files.map((file, index) => ({
            ...file,
            name: `testpack-0000${index + 1}-of-00002.gguf`,
          })),
        },
        release: LLAMA_DARWIN_ARM64_RELEASE,
        qualify: () => ({ ...profile, contextTokens: 128 }),
        startupMs: 20_000,
      },
    );
    cleanup.push(() => provider.stop());
    // The start handshake includes a real token-producing completion. The
    // tiny base model is a transport fixture, so do not grade its answer.
    expect((await provider.start()).readiness.state).toBe('ready');
    expect((await provider.status()).readiness.state).toBe('ready');
  },
);
