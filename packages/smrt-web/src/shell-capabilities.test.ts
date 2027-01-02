import { describe, expect, it, vi } from 'vitest';
import {
  resolveShellCapabilities,
  type ShellCapabilities,
  type ShellConfiguration,
  type ShellPreset,
} from './index.js';

const cases: [ShellPreset, (keyof ShellCapabilities)[]][] = [
  ['hosted', ['hostedUI', 'cloud']],
  ['offline-capable', ['packagedUI', 'hostedUI', 'cloud', 'offline']],
  ['standalone', ['packagedUI', 'local']],
  ['local-and-cloud', ['packagedUI', 'hostedUI', 'local', 'cloud']],
  ['paired', ['paired']],
];

describe('shell capability composition', () => {
  it.each(
    cases,
  )('resolves the %s preset without granting extra features', (preset, enabled) => {
    const plan = resolveShellCapabilities({ preset });
    expect(
      Object.keys(plan).filter((key) => plan[key as keyof ShellCapabilities]),
    ).toEqual(enabled);
    expect(Object.values(plan)).toHaveLength(6);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(resolveShellCapabilities({ preset }, plan)).toEqual(plan);
  });

  it('allows cloud services without remote pages, preserving the other presets', () => {
    const config = { preset: 'offline-capable', hostedUI: false } as const;
    const plan = resolveShellCapabilities(config);
    expect(plan).toMatchObject({
      cloud: true,
      local: false,
      hostedUI: false,
      offline: true,
    });
    expect(resolveShellCapabilities({ preset: config.preset }).hostedUI).toBe(
      true,
    );
    expect(
      resolveShellCapabilities({
        preset: 'standalone',
        paired: true,
      }),
    ).toMatchObject({
      local: true,
      paired: true,
      cloud: false,
    });
  });

  it('keeps a paired desktop and cloud API separate from the hosted cloud browser', () => {
    const installed = {
      packagedUI: true,
      hostedUI: false,
      local: true,
      cloud: true,
      paired: true,
      offline: false,
    };
    expect(
      resolveShellCapabilities({ preset: 'paired' }, installed),
    ).toMatchObject({
      hostedUI: false,
      paired: true,
      packagedUI: false,
    });
    expect(
      resolveShellCapabilities(
        {
          preset: 'local-and-cloud',
          hostedUI: false,
          paired: true,
        },
        installed,
      ),
    ).toEqual(installed);
    expect(() =>
      resolveShellCapabilities({ preset: 'hosted' }, installed),
    ).toThrow(/hostedUI/);
    expect(() =>
      resolveShellCapabilities({ preset: 'hosted', paired: true }, installed),
    ).toThrow(/hostedUI/);
    expect(
      resolveShellCapabilities(
        { preset: 'hosted', paired: true },
        { ...installed, hostedUI: true },
      ),
    ).toMatchObject({ hostedUI: true, paired: true });
  });

  it('requires explicit host support without silently downgrading or adding capabilities', () => {
    const host = resolveShellCapabilities({ preset: 'offline-capable' });
    expect(() =>
      resolveShellCapabilities({ preset: 'local-and-cloud' }, host),
    ).toThrow(/local/);
    expect(() =>
      resolveShellCapabilities({ preset: 'hosted', paired: true }, host),
    ).toThrow(/paired/);
    expect(resolveShellCapabilities({ preset: 'hosted' }, host)).toEqual(
      resolveShellCapabilities({ preset: 'hosted' }),
    );
    for (const malformed of [
      undefined,
      null,
      {},
      { ...host, cloud: 1 },
      { ...host, bridge: true },
      Object.create(host),
    ]) {
      expect(() =>
        resolveShellCapabilities({ preset: 'hosted' }, malformed),
      ).toThrow(TypeError);
    }
  });

  it.each([
    { preset: 'hosted', offline: true },
    { preset: 'paired', local: true },
    { preset: 'paired', hostedUI: true },
    { preset: 'hosted', hostedUI: false },
    { preset: 'standalone', hostedUI: true },
    { preset: 'standalone', local: false },
  ] satisfies ShellConfiguration[])('rejects incompatible choices %j', (config) => {
    expect(() => resolveShellCapabilities(config)).toThrow(TypeError);
  });

  it('rejects undeclared authority, malformed inputs and accessors without executing them', () => {
    const getter = vi.fn(() => true);
    const config = { preset: 'hosted' };
    for (const value of [
      null,
      undefined,
      'hosted',
      [],
      {},
      { preset: 'unknown' },
      { preset: '__proto__' },
      { preset: 'constructor' },
      { ...config, nativeBridge: true },
      { ...config, packagedUI: 'true' },
      { ...config, offline: undefined },
      { ...config, [Symbol()]: true },
      Object.create(config),
      Object.defineProperty({ ...config }, 'local', {
        enumerable: true,
        get: getter,
      }),
    ]) {
      expect(() =>
        resolveShellCapabilities(value as ShellConfiguration),
      ).toThrow(TypeError);
    }
    expect(getter).not.toHaveBeenCalled();
  });
});
