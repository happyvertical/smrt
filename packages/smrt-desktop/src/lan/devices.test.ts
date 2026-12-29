import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deviceName,
  LAN_DEVICES_FILENAME,
  LanDeviceRegistry,
  LanDevicesError,
  MAX_LAN_DEVICES,
} from './devices.js';

const posix = process.platform !== 'win32';
const directory = () => mkdtemp(join(tmpdir(), 'smrt-lan-devices-'));

describe('LanDeviceRegistry', () => {
  it('keeps a phone paired across restarts, however long, and stores only a hash', async () => {
    const dir = await directory();
    let now = Date.UTC(2026, 0, 1);
    const first = await LanDeviceRegistry.open({
      directory: dir,
      now: () => now,
    });
    const { device, credential } = await first.add('Pixel');
    expect(credential).toMatch(/^smrt_phone_[A-Za-z0-9_-]{43}$/);

    const path = join(dir, LAN_DEVICES_FILENAME);
    const text = await readFile(path, 'utf8');
    expect(text).not.toContain(credential);
    expect(text).not.toContain(credential.slice('smrt_phone_'.length));
    if (posix) expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(dir)).toEqual([LAN_DEVICES_FILENAME]);

    now += 20 * 365 * 24 * 3600 * 1000;
    const second = await LanDeviceRegistry.open({
      directory: dir,
      now: () => now,
    });
    expect(second.authenticate(credential)).toEqual(device);
    expect(second.list()).toEqual([device]);
    expect(JSON.stringify(second.list())).not.toMatch(/hash|smrt_phone_/i);
  });

  it('reads a list written before phones were tied to a person, and refuses a damaged tie', async () => {
    const dir = await directory();
    await (await LanDeviceRegistry.open({ directory: dir })).add('Pixel');
    const path = join(dir, LAN_DEVICES_FILENAME);
    const file = JSON.parse(await readFile(path, 'utf8'));
    const rewrite = (pairedBy: unknown) => {
      file.devices[0].pairedBy = pairedBy;
      return writeFile(path, JSON.stringify(file), { mode: 0o600 });
    };
    await rewrite(undefined);
    const [old] = (await LanDeviceRegistry.open({ directory: dir })).list();
    expect(old?.pairedBy).toBeNull();
    for (const damaged of ['user-1', { userId: 'user-1' }, { userId: '' }]) {
      await rewrite(damaged);
      await expect(LanDeviceRegistry.open({ directory: dir })).rejects.toThrow(
        LanDevicesError,
      );
    }
  });

  it('forgets a revoked phone at once and after a restart, leaving the others', async () => {
    const dir = await directory();
    const registry = await LanDeviceRegistry.open({ directory: dir });
    const lost = await registry.add('Lost');
    const kept = await registry.add('Kept');
    const revoking = registry.revoke(lost.device.id);
    // Before the write has finished.
    expect(registry.authenticate(lost.credential)).toBeUndefined();
    expect(await revoking).toBe(true);
    expect(await registry.revoke(lost.device.id)).toBe(false);

    const reopened = await LanDeviceRegistry.open({ directory: dir });
    expect(reopened.authenticate(lost.credential)).toBeUndefined();
    expect(reopened.authenticate(kept.credential)?.id).toBe(kept.device.id);
  });

  it('never brings a revoked phone back through a concurrent write', async () => {
    const dir = await directory();
    const registry = await LanDeviceRegistry.open({ directory: dir });
    const lost = await registry.add('Lost');
    registry.touch(lost.device.id);
    const adding = registry.add('New');
    await Promise.all([registry.revoke(lost.device.id), adding]);
    registry.touch(lost.device.id);
    await registry.flush();
    const reopened = await LanDeviceRegistry.open({ directory: dir });
    expect(reopened.list().map((device) => device.name)).toEqual(['New']);
  });

  it('refuses a revoked phone even when the write fails, and retries the write', async () => {
    const dir = join(await directory(), 'lan');
    const registry = await LanDeviceRegistry.open({ directory: dir });
    const lost = await registry.add('Lost');
    await rm(dir, { recursive: true });
    await expect(registry.revoke(lost.device.id)).rejects.toThrow();
    expect(registry.authenticate(lost.credential)).toBeUndefined();
    await expect(registry.add('New')).rejects.toThrow();
    expect(registry.list()).toEqual([]);

    // Recreates the directory; the pending revocation is written on retry.
    await LanDeviceRegistry.open({ directory: dir });
    await registry.revoke(lost.device.id);
    expect(
      JSON.parse(await readFile(join(dir, LAN_DEVICES_FILENAME), 'utf8')),
    ).toEqual({ v: 1, devices: [] });
  });

  it('records when a phone was last seen without a write per request', async () => {
    const dir = await directory();
    let now = Date.UTC(2026, 0, 1);
    const registry = await LanDeviceRegistry.open({
      directory: dir,
      now: () => now,
    });
    const { device } = await registry.add('Pixel');
    const onDisk = async () =>
      (await LanDeviceRegistry.open({ directory: dir })).list()[0]?.lastSeenAt;
    registry.touch(device.id);
    // Waits for the write in progress.
    await registry.flush();
    const firstSeen = new Date(now).toISOString();
    expect(await onDisk()).toBe(firstSeen);

    now += 60_000;
    registry.touch(device.id);
    expect(registry.list()[0]?.lastSeenAt).toBe(new Date(now).toISOString());
    expect(await onDisk()).toBe(firstSeen);
    await registry.flush();
    expect(await onDisk()).toBe(new Date(now).toISOString());
  });

  it('fails closed on a damaged list and leaves it in place', async () => {
    const dir = await directory();
    const path = join(dir, LAN_DEVICES_FILENAME);
    for (const text of [
      '',
      '{',
      'null',
      '[]',
      '{"v":2,"devices":[]}',
      '{"v":1,"devices":[{}]}',
      '{"v":1,"devices":[null]}',
    ]) {
      await writeFile(path, text, { mode: 0o600 });
      await expect(
        LanDeviceRegistry.open({ directory: dir }),
      ).rejects.toBeInstanceOf(LanDevicesError);
      expect(await readFile(path, 'utf8')).toBe(text);
    }
  });

  it.runIf(posix)('refuses a list others can read', async () => {
    const dir = await directory();
    await (await LanDeviceRegistry.open({ directory: dir })).add('Pixel');
    await chmod(join(dir, LAN_DEVICES_FILENAME), 0o644);
    await expect(LanDeviceRegistry.open({ directory: dir })).rejects.toThrow(
      /readable by no one else/,
    );
  });

  it('refuses malformed credentials and more phones than the limit', async () => {
    const dir = await directory();
    const registry = await LanDeviceRegistry.open({ directory: dir });
    for (const value of ['', 'smrt_phone_', `smrt_mcp_${'a'.repeat(43)}`]) {
      expect(registry.authenticate(value)).toBeUndefined();
    }
    for (let i = 0; i < MAX_LAN_DEVICES; i++) await registry.add(`Phone ${i}`);
    await expect(registry.add('One more')).rejects.toThrow(RangeError);
    expect(registry.list()).toHaveLength(MAX_LAN_DEVICES);
  });
});

describe('deviceName', () => {
  it.each([
    ['  Ana’s  phone ', 'Ana’s phone'],
    ['a\u0000b\nc', 'a b c'],
    ['safe\u202Eenohp', 'safe enohp'],
    ['', 'Phone'],
    [' \u200B ', 'Phone'],
    [42, 'Phone'],
    ['x'.repeat(200), 'x'.repeat(80)],
  ])('cleans %j', (value, name) => {
    expect(deviceName(value)).toBe(name);
  });
});
