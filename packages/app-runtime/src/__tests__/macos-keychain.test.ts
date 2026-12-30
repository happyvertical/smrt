import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMacOsKeychain,
  createPlatformKeychain,
  KeychainOperationError,
} from '../keychain-vault-key-store.js';

// Block the CLI too, so a regression never touches the operator's Keychain.
const fake = vi.hoisted(() => ({
  open: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
  spawn: vi.fn(() => {
    throw new Error('unexpected child process');
  }),
}));
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: fake.spawn,
}));
vi.mock('../macos-keyring.js', () => ({
  macOsKeyring: () => ({
    AsyncEntry: class {
      constructor(service: string, account: string) {
        fake.open(service, account);
      }
      getPassword = fake.get;
      setPassword = fake.set;
      deleteCredential = fake.remove;
    },
  }),
}));

describe('native macOS Keychain', () => {
  const service = 'smrt-vault.example';
  const account = 'vault-key-encryption-key';
  beforeEach(() => vi.resetAllMocks());

  it('enrolls and reopens the same item in the sidecar without launching a tool', async () => {
    const keychain = createPlatformKeychain('darwin');
    if (!keychain) throw new Error('Expected a macOS keychain');
    const bytes = randomBytes(32);
    const hex = bytes.toString('hex');
    fake.get.mockResolvedValueOnce(null).mockResolvedValueOnce(hex);
    expect(await keychain.get(service, account)).toBeNull();
    await keychain.set(service, account, bytes);
    expect(fake.set).toHaveBeenCalledWith(hex);
    const reopened = createMacOsKeychain();
    expect(await reopened.get(service, account)).toEqual(new Uint8Array(bytes));
    await reopened.delete(service, account);
    expect(fake.remove).toHaveBeenCalledOnce();
    expect(fake.open.mock.calls).toEqual(Array(4).fill([service, account]));
    expect(fake.spawn).not.toHaveBeenCalled();
  });

  it('rejects bad names before opening an entry', async () => {
    await expect(
      createMacOsKeychain().get(service, 'bad name'),
    ).rejects.toBeInstanceOf(KeychainOperationError);
    expect(fake.open).not.toHaveBeenCalled();
  });

  it('keeps denial, malformed data and native errors distinct from missing items', async () => {
    const denied = new Error('private OS diagnostic');
    fake.get.mockRejectedValueOnce(denied).mockResolvedValueOnce('not hex');
    fake.set.mockRejectedValueOnce(denied);
    fake.remove.mockRejectedValueOnce(denied);
    const store = createMacOsKeychain();
    for (const operation of [
      () => store.get(service, account),
      () => store.get(service, account),
      () => store.set(service, account, randomBytes(32)),
      () => store.delete(service, account),
    ]) {
      await expect(operation()).rejects.toMatchObject({
        code: 'keychain_operation_failed',
        message: 'The OS keychain operation failed',
      });
    }
    expect(fake.spawn).not.toHaveBeenCalled();
  });
});
