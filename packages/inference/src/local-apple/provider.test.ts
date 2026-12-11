import { describe, expect, it, vi } from 'vitest';
import { appleProvider } from './provider.js';

const host = {
  platform: 'darwin' as const,
  arch: 'arm64',
  darwinRelease: '25.6.0',
};
const input = {
  system: 'Respond briefly.',
  prompt: 'Hello',
  maxOutputTokens: 42,
};

describe('Apple Foundation Models provider', () => {
  it.each([
    [{ platform: 'win32', arch: 'arm64' }, 'unsupported-platform'],
    [{ platform: 'linux' }, 'unsupported-platform'],
    [{ darwinRelease: '24.6.0' }, 'unsupported-os'],
    [{ arch: 'x64' }, 'unsupported-hardware'],
  ] as const)('reports an unsupported host without starting its bridge', async (wrongHost, reason) => {
    const bridge = vi.fn();
    const provider = appleProvider({ ...host, ...wrongHost, bridge });
    await expect(provider.status()).resolves.toMatchObject({
      readiness: { state: 'unavailable', reason },
    });
    await expect(provider.complete(input)).rejects.toMatchObject({
      code: reason,
    });
    expect(bridge).not.toHaveBeenCalled();
  });

  it.each([
    'apple-intelligence-disabled',
    'model-not-ready',
    'unsupported-hardware',
    'os-refusal',
  ])('preserves the system reason %s', async (reason) => {
    const provider = appleProvider({
      ...host,
      bridge: async () => ({ code: reason }),
    });
    await expect(provider.status()).resolves.toMatchObject({
      readiness: { state: 'unavailable', reason },
    });
    await expect(provider.complete(input)).rejects.toMatchObject({
      code: reason,
    });
  });

  it('reports ready and forwards the bounded text request', async () => {
    const bridge = vi
      .fn()
      .mockResolvedValueOnce({ code: 'ready' })
      .mockResolvedValueOnce({ code: 'completed', text: 'Hello!' });
    const provider = appleProvider({ ...host, bridge });
    await expect(provider.status()).resolves.toEqual({
      target: {
        id: 'apple-foundation-models',
        label: 'Apple Foundation Models',
        kind: 'system',
      },
      readiness: { state: 'ready' },
    });
    await expect(provider.complete(input)).resolves.toEqual({ text: 'Hello!' });
    expect(bridge).toHaveBeenNthCalledWith(
      1,
      { operation: 'status' },
      undefined,
    );
    expect(bridge).toHaveBeenNthCalledWith(
      2,
      { operation: 'complete', ...input },
      undefined,
    );
  });

  it('reports a missing packaged helper as runtime unavailable', async () => {
    const provider = appleProvider(host);
    await expect(provider.status()).resolves.toMatchObject({
      readiness: { state: 'unavailable', reason: 'runtime-unavailable' },
    });
  });

  it.each([
    undefined,
    { code: 'unknown-status' },
    { code: 'completed', text: 3 },
    { code: 'completed', text: '🔥'.repeat(4097) },
  ])('fails closed on a malformed or unknown reply', async (reply) => {
    const provider = appleProvider({ ...host, bridge: async () => reply });
    await expect(provider.status()).resolves.toMatchObject({
      readiness: { state: 'unavailable', reason: 'runtime-unavailable' },
    });
    await expect(provider.complete(input)).rejects.toMatchObject({
      code: 'runtime-unavailable',
    });
  });

  it('redacts exceptions from the bridge and releases the completion slot', async () => {
    const bridge = vi
      .fn()
      .mockRejectedValueOnce(new Error('private diagnostics'))
      .mockResolvedValueOnce({ code: 'completed', text: 'ok' });
    const provider = appleProvider({ ...host, bridge });
    await expect(provider.complete(input)).rejects.toThrow(
      'Apple Foundation Models: runtime-unavailable',
    );
    await expect(provider.complete(input)).resolves.toEqual({ text: 'ok' });
  });

  it.each([
    { maxOutputTokens: 0 },
    { maxOutputTokens: 513 },
    { maxOutputTokens: 1.5 },
    { prompt: ' ' },
    { prompt: '🔥'.repeat(2048) },
    { system: 'x'.repeat(8192) },
  ])('rejects an invalid or oversized request before starting the bridge', async (invalid) => {
    const bridge = vi.fn();
    const provider = appleProvider({ ...host, bridge });
    await expect(
      provider.complete({ ...input, ...invalid }),
    ).rejects.toMatchObject({ code: 'invalid-request' });
    expect(bridge).not.toHaveBeenCalled();
  });

  it('skips pre-cancelled requests and refuses concurrent completions', async () => {
    let finish!: (value: unknown) => void;
    const reply = new Promise<unknown>((resolve) => {
      finish = resolve;
    });
    const bridge = vi.fn(() => reply);
    const provider = appleProvider({ ...host, bridge });
    await expect(
      provider.complete({ ...input, signal: AbortSignal.abort('private') }),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(bridge).not.toHaveBeenCalled();
    const pending = provider.complete(input);
    await expect(provider.complete(input)).rejects.toMatchObject({
      code: 'busy',
    });
    finish({ code: 'completed', text: 'ok' });
    await expect(pending).resolves.toEqual({ text: 'ok' });
  });
});
