import { spawn as spawnProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  browserCommand,
  chatgptFailureNote,
  openSystemBrowser,
  type SpawnLike,
} from './support.js';

const CHATGPT_SETTINGS_HREF = '/settings/assistant#chatgpt';
const failureNote = chatgptFailureNote;
const noteFor = (error: unknown) => failureNote(error, CHATGPT_SETTINGS_HREF);
const URL_OK = 'https://auth.openai.com/fixture?first=one&second=two';

function stubSpawn() {
  const unref = vi.fn();
  const child = Object.assign(new EventEmitter(), { unref });
  const spawn = vi.fn<SpawnLike>().mockReturnValue(child);
  return { spawn, child, unref };
}

describe('openSystemBrowser', () => {
  it.each([
    ['darwin', 'open'],
    ['linux', 'xdg-open'],
  ] as const)('uses the system opener on %s', async (platform, command) => {
    const { spawn, child, unref } = stubSpawn();
    const result = openSystemBrowser(URL_OK, { platform, spawn });
    child.emit('exit', 0, null);
    expect(await result).toBe(true);
    expect(spawn).toHaveBeenCalledExactlyOnceWith(command, [URL_OK], {
      detached: true,
      stdio: 'ignore',
    });
    expect(unref).toHaveBeenCalledOnce();
  });

  it('on Windows passes the address as one argument, with no shell', async () => {
    const { spawn, child } = stubSpawn();
    const url = `${URL_OK}&q=" & calc & "%PATH%`;
    const result = openSystemBrowser(url, { platform: 'win32', spawn });
    child.emit('exit', 0, null);
    expect(await result).toBe(true);
    expect(spawn).toHaveBeenCalledExactlyOnceWith(
      'rundll32',
      [
        'url.dll,FileProtocolHandler',
        `${URL_OK}&q=%22%20&%20calc%20&%20%22%PATH%`,
      ],
      { detached: true, stdio: 'ignore' },
    );
  });

  it('refuses any address that is not https on the sign-in host, spawning nothing', async () => {
    const { spawn } = stubSpawn();
    for (const bad of [
      'http://auth.openai.com/x',
      'https://evil.example.com/x',
      'https://auth.openai.com.evil.example/x',
      'https://user@auth.openai.com/x',
      'file:///etc/passwd',
      'javascript:alert(1)',
      '--help',
      '',
    ])
      await expect(
        openSystemBrowser(bad, { platform: 'darwin', spawn }),
      ).rejects.toThrow(/sign-in page/);
    expect(spawn).not.toHaveBeenCalled();
  });

  it.each([
    [0, true],
    [7, false],
  ])('uses status %s from a real child that exits after spawning', async (code, opened) => {
    const spawned = vi.fn();
    const spawn: SpawnLike = (_command, _args, options) => {
      // No launcher, network or auth values reach the fixture subprocess.
      const child = spawnProcess(
        process.execPath,
        ['-e', `setTimeout(() => process.exit(${code}), 150)`],
        { detached: options.detached, stdio: options.stdio, env: {} },
      );
      child.once('spawn', spawned);
      return child;
    };
    expect(await openSystemBrowser(URL_OK, { spawn })).toBe(opened);
    expect(spawned).toHaveBeenCalledOnce();
  });

  it('reports false when the opener cannot start', async () => {
    const spawn: SpawnLike = () => {
      throw new Error('fixture spawn failure');
    };
    expect(await openSystemBrowser(URL_OK, { spawn })).toBe(false);
    const adapter = stubSpawn();
    const result = openSystemBrowser(URL_OK, { spawn: adapter.spawn });
    adapter.child.emit('error', new Error('fixture spawn error'));
    expect(await result).toBe(false);
  });

  it('does not claim success with an error-only spawn adapter', async () => {
    const spawn: SpawnLike = () => ({
      unref: vi.fn(),
      once: vi.fn(),
    });
    expect(await openSystemBrowser(URL_OK, { spawn })).toBe(false);
  });

  it('reports false when the opener is terminated by a signal', async () => {
    const { spawn, child } = stubSpawn();
    const result = openSystemBrowser(URL_OK, { spawn });
    child.emit('exit', null, 'SIGTERM');
    expect(await result).toBe(false);
  });

  it('clears the deadline when the opener exits', async () => {
    vi.useFakeTimers();
    try {
      const { spawn, child } = stubSpawn();
      const result = openSystemBrowser(URL_OK, { spawn });
      expect(vi.getTimerCount()).toBe(1);
      child.emit('exit', 0, null);
      expect(vi.getTimerCount()).toBe(0);
      await expect(result).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back after a bounded wait and safely handles late child events', async () => {
    vi.useFakeTimers();
    try {
      const { spawn, child } = stubSpawn();
      const result = openSystemBrowser(URL_OK, { spawn });
      const resolved = vi.fn();
      void result.then(resolved);
      await vi.advanceTimersByTimeAsync(50);
      expect(resolved).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2950);
      expect(await result).toBe(false);
      expect(() =>
        child.emit('error', new Error('late opener error')),
      ).not.toThrow();
      child.emit('exit', 0, null);
      expect(resolved).toHaveBeenCalledExactlyOnceWith(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has a command for every platform', () => {
    expect(browserCommand(URL_OK, 'freebsd').command).toBe('xdg-open');
  });
});

describe('chatgptFailureNote', () => {
  const named = (name: string, code?: string) =>
    Object.assign(new Error('x'), { name, code });
  it('gives each plan failure words, and a sign-in action only where it helps', () => {
    const revoked = noteFor(named('ChatGPTPlanSessionRevokedError'));
    expect(revoked?.action).toEqual({
      label: 'Sign in again',
      href: CHATGPT_SETTINGS_HREF,
    });
    expect(noteFor(named('ChatGPTPlanWorkspaceError'))?.action).toBeDefined();
    expect(
      noteFor(named('ChatGPTPlanUsageLimitError'))?.action,
    ).toBeUndefined();
    expect(
      noteFor(named('ChatGPTPlanUsageUnavailableError'))?.action,
    ).toBeUndefined();
    expect(
      noteFor(
        named(
          'ChatGPTPlanError',
          'subscription_sharing_unsupported_capability',
        ),
      )?.code,
    ).toBe('chatgpt_unsupported');
    expect(noteFor(new Error('boom'))).toBeUndefined();
    expect(vi.isMockFunction(chatgptFailureNote)).toBe(false);
  });
});
