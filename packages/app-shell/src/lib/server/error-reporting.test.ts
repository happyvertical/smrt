import {
  initServerErrorReporting,
  resetServerErrorReporting,
} from '@happyvertical/smrt-product-kit/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installErrorReporting } from './error-reporting.ts';

const DSN = 'https://fakekey@glitchtip.invalid/1';

function fakeSdk() {
  return { init: vi.fn(), captureException: vi.fn() };
}

afterEach(() => resetServerErrorReporting());

describe('installErrorReporting', () => {
  it('without a DSN never loads or initialises the SDK', async () => {
    const loadSdk = vi.fn(async () => fakeSdk());
    const reporter = await installErrorReporting({ env: {}, loadSdk });
    expect(reporter).toBeUndefined();
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it('treats a blank DSN as unset', async () => {
    const loadSdk = vi.fn(async () => fakeSdk());
    await installErrorReporting({ env: { GLITCHTIP_DSN: '   ' }, loadSdk });
    expect(loadSdk).not.toHaveBeenCalled();
  });

  it('with a DSN initialises reporting through the kit', async () => {
    const sdk = fakeSdk();
    const reporter = await installErrorReporting({
      env: { GLITCHTIP_DSN: DSN },
      loadSdk: async () => sdk,
      release: 'r1',
    });
    expect(reporter?.enabled).toBe(true);
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.init.mock.calls[0][0]).toMatchObject({
      dsn: DSN,
      release: 'r1',
      sendDefaultPii: false,
    });
  });

  it('leaves the SDK crash handlers out so the host owns the exit', async () => {
    const sdk = fakeSdk();
    await installErrorReporting({
      env: { GLITCHTIP_DSN: DSN },
      loadSdk: async () => sdk,
    });
    const kept = sdk.init.mock.calls[0][0].integrations([
      { name: 'OnUncaughtException' },
      { name: 'OnUnhandledRejection' },
      { name: 'Http' },
    ]);
    expect(kept.map((i: { name: string }) => i.name)).toEqual(['Http']);
  });

  it('does not initialise twice, whichever side went first', async () => {
    const env = { GLITCHTIP_DSN: DSN };
    const shellSdk = fakeSdk();
    const first = await installErrorReporting({
      env,
      loadSdk: async () => shellSdk,
    });
    const again = await installErrorReporting({
      env,
      loadSdk: async () => shellSdk,
    });
    expect(again).toBe(first);
    expect(shellSdk.init).toHaveBeenCalledTimes(1);

    // The app called the kit itself first: the shell reuses it, loads nothing.
    resetServerErrorReporting();
    const appSdk = fakeSdk();
    const own = initServerErrorReporting({ sdk: appSdk, env });
    const loadSdk = vi.fn(async () => fakeSdk());
    expect(await installErrorReporting({ env, loadSdk })).toBe(own);
    expect(loadSdk).not.toHaveBeenCalled();
    expect(appSdk.init).toHaveBeenCalledTimes(1);

    // And the app calling after the shell is also a no-op.
    resetServerErrorReporting();
    const shell = await installErrorReporting({
      env,
      loadSdk: async () => fakeSdk(),
    });
    const late = fakeSdk();
    expect(initServerErrorReporting({ sdk: late, env })).toBe(shell);
    expect(late.init).not.toHaveBeenCalled();
  });

  it('a missing SDK warns once and never blocks startup', async () => {
    const warn = vi.fn();
    const reporter = await installErrorReporting({
      env: { GLITCHTIP_DSN: DSN },
      loadSdk: async () => {
        throw new Error('Optional dependency not available');
      },
      warn,
    });
    expect(reporter).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('GLITCHTIP_DSN');
    expect(warn.mock.calls[0][0]).not.toContain(DSN);
  });
});
