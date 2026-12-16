import { generateKeyPairSync } from 'node:crypto';
import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { certificatePin } from '@happyvertical/smrt-connection-ticket/node';
import { describe, expect, it } from 'vitest';
import { createLanCertificate } from './certificate.js';
import {
  LAN_IDENTITY_FILENAME,
  LanIdentityError,
  loadLanIdentity,
} from './identity.js';

const posix = process.platform !== 'win32';

async function directory(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'smrt-lan-identity-'));
}

describe('loadLanIdentity', () => {
  it('creates the identity once and reloads the same pin', async () => {
    const dir = join(await directory(), 'nested', 'lan');
    const first = await loadLanIdentity({ directory: dir });
    expect(first.created).toBe(true);
    expect(first.pin).toBe(await certificatePin(first.certificate));
    expect(first.pin).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const second = await loadLanIdentity({ directory: dir });
    expect(second).toEqual({ ...first, created: false });
    expect(await readdir(dir)).toEqual([LAN_IDENTITY_FILENAME]);
    if (posix) {
      expect((await stat(join(dir, LAN_IDENTITY_FILENAME))).mode & 0o777).toBe(
        0o600,
      );
      expect((await stat(dir)).mode & 0o077).toBe(0);
    }
  });

  it('agrees on one identity when first starts race', async () => {
    const dir = await directory();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => loadLanIdentity({ directory: dir })),
    );
    expect(new Set(results.map((result) => result.pin)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await readdir(dir)).toEqual([LAN_IDENTITY_FILENAME]);
  });

  it('fails closed on a damaged file and leaves it in place', async () => {
    const dir = await directory();
    const path = join(dir, LAN_IDENTITY_FILENAME);
    for (const text of ['', '{', '{"v":2,"key":"","certificate":""}', '[]']) {
      await writeFile(path, text, { mode: 0o600 });
      await expect(loadLanIdentity({ directory: dir })).rejects.toBeInstanceOf(
        LanIdentityError,
      );
      expect(await readFile(path, 'utf8')).toBe(text);
    }
  });

  it('refuses a certificate that is not for the key, or a key of another kind', async () => {
    const dir = await directory();
    const path = join(dir, LAN_IDENTITY_FILENAME);
    const one = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const two = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await writeFile(
      path,
      JSON.stringify({
        v: 1,
        key: one.privateKey.export({ type: 'pkcs8', format: 'pem' }),
        certificate: createLanCertificate(two.privateKey),
      }),
      { mode: 0o600 },
    );
    await expect(loadLanIdentity({ directory: dir })).rejects.toThrow(
      /not for the key/,
    );

    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await writeFile(
      path,
      JSON.stringify({
        v: 1,
        key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }),
        certificate: createLanCertificate(one.privateKey),
      }),
      { mode: 0o600 },
    );
    await expect(loadLanIdentity({ directory: dir })).rejects.toThrow(
      /not ECDSA P-256/,
    );
  });

  it.runIf(posix)(
    'refuses a file others can read, or a symbolic link',
    async () => {
      const dir = await directory();
      const created = await loadLanIdentity({ directory: dir });
      const path = join(dir, LAN_IDENTITY_FILENAME);
      await chmod(path, 0o644);
      await expect(loadLanIdentity({ directory: dir })).rejects.toThrow(
        /readable by no one else/,
      );

      const other = await directory();
      await symlink(path, join(other, LAN_IDENTITY_FILENAME));
      await chmod(path, 0o600);
      await expect(loadLanIdentity({ directory: other })).rejects.toThrow(
        /symbolic link/,
      );
      expect((await loadLanIdentity({ directory: dir })).pin).toBe(created.pin);
    },
  );

  it.runIf(posix)('refuses a directory others can write to', async () => {
    const dir = await directory();
    const created = await loadLanIdentity({ directory: dir });
    for (const mode of [0o770, 0o757]) {
      await chmod(dir, mode);
      await expect(loadLanIdentity({ directory: dir })).rejects.toThrow(
        /writable by no one else/,
      );
    }
    await chmod(dir, 0o755);
    expect((await loadLanIdentity({ directory: dir })).pin).toBe(created.pin);
  });

  it('needs an absolute directory', async () => {
    await expect(
      loadLanIdentity({ directory: 'relative/lan' }),
    ).rejects.toThrow(TypeError);
  });
});
