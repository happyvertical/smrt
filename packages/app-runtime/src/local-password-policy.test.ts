import {
  access,
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PasswordCredentialService } from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  initializeLocalApplicationRuntime,
  type LocalApplicationRuntime,
  type LocalApplicationRuntimeOptions,
} from './index.js';
import {
  restoreInstallation,
  retireInstallation,
} from './installation-custody.js';
import type { VaultKeyStore } from './vault-key-store.js';

const OWNER_PASSWORD = 'an isolated test owner password';
const OWNER_EMAIL = 'owner@example.test';

function memoryKeyStore() {
  const items = new Map<string, Uint8Array>();
  const store = {
    get: vi.fn(async (name: string) => items.get(name)?.slice() ?? null),
    set: vi.fn(async (name: string, value: Uint8Array) => {
      items.set(name, value.slice());
    }),
    delete: vi.fn(async (name: string) => {
      items.delete(name);
    }),
  } satisfies VaultKeyStore;
  return { store, items };
}

describe('installation password policy', () => {
  let root: string;
  let options: LocalApplicationRuntimeOptions;
  const opened = new Set<LocalApplicationRuntime>();

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-password-key-')));
    vi.stubEnv('HOME', root);
    vi.stubEnv('XDG_STATE_HOME', root);
    vi.stubEnv('LOCALAPPDATA', root);
    const sourceRoot = join(root, 'source');
    await mkdir(sourceRoot);
    options = {
      appId: 'password-key',
      sourceRoot,
      dataDirectory: join(root, 'data'),
      localPasswordPolicy: { minLength: 24 },
    };
  });

  afterEach(async () => {
    for (const runtime of opened) await runtime.db.close?.();
    opened.clear();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function boot(overrides: Partial<LocalApplicationRuntimeOptions> = {}) {
    const result = await initializeLocalApplicationRuntime({
      ...options,
      ...overrides,
    });
    opened.add(result.runtime);
    return result;
  }

  async function close(runtime: LocalApplicationRuntime) {
    await runtime.db.close?.();
    opened.delete(runtime);
  }

  function policyOf(runtime: LocalApplicationRuntime) {
    const policy = runtime.getPasswordPolicy?.();
    if (!policy?.pepper)
      throw new Error('expected a server-only password policy');
    return policy;
  }

  async function claim(result: Awaited<ReturnType<typeof boot>>) {
    if (!result.bootstrap) throw new Error('expected an invitation');
    return result.runtime.claimOwner({
      token: result.bootstrap.token,
      name: 'Owner',
      email: OWNER_EMAIL,
      password: OWNER_PASSWORD,
    });
  }

  async function signIn(runtime: LocalApplicationRuntime) {
    const service = await PasswordCredentialService.create({
      db: runtime.db,
      password: policyOf(runtime),
    });
    return service.signIn({
      identifier: OWNER_EMAIL,
      password: OWNER_PASSWORD,
      tenantId: 'unique-active-membership',
    });
  }

  it('enrolls once under the initialization lock and uses the same policy after restart', async () => {
    const { store, items } = memoryKeyStore();
    const [first, concurrent] = await Promise.all([
      boot({ vaultKeyStore: store }),
      boot({ vaultKeyStore: store }),
    ]);
    const policy = policyOf(first.runtime);
    expect(policy.minLength).toBe(24);
    expect(policyOf(concurrent.runtime).pepper === policy.pepper).toBe(true);
    expect(store.set).toHaveBeenCalledTimes(1);

    const owner = await claim(first.bootstrap ? first : concurrent);
    await expect(signIn(first.runtime)).resolves.toMatchObject({
      userId: owner.userId,
    });
    expect(JSON.stringify(policy)).toBe('{"minLength":24}');
    expect(
      JSON.stringify(await first.runtime.diagnostics()).includes(
        policy.pepper ?? '',
      ),
    ).toBe(false);

    const masterKey = await first.runtime.secretMasterKey?.();
    expect(masterKey !== policy.pepper).toBe(true);
    expect(items.size).toBe(2);

    await close(first.runtime);
    await close(concurrent.runtime);
    const restarted = await boot({ vaultKeyStore: store });
    expect(policyOf(restarted.runtime).pepper === policy.pepper).toBe(true);
    await expect(signIn(restarted.runtime)).resolves.toMatchObject({
      userId: owner.userId,
    });
    expect(store.set).toHaveBeenCalledTimes(2);
  });

  it('rejects combining the local password key with an operator policy', async () => {
    const { store } = memoryKeyStore();
    await expect(
      boot({
        vaultKeyStore: store,
        passwordPolicy: { allowUnpepperedPasswords: true },
      }),
    ).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(store.get).not.toHaveBeenCalled();
    expect(store.set).not.toHaveBeenCalled();
  });

  it('never replaces a missing or malformed key for an established installation', async () => {
    const { store, items } = memoryKeyStore();
    const { runtime } = await boot({ vaultKeyStore: store });
    await close(runtime);
    const [item] = items.keys();
    items.set(item, new Uint8Array(31));
    await expect(boot({ vaultKeyStore: store })).rejects.toMatchObject({
      code: 'local_password_policy_unavailable',
    });
    items.delete(item);
    await expect(boot({ vaultKeyStore: store })).rejects.toMatchObject({
      code: 'local_password_policy_unavailable',
    });
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(items.size).toBe(0);
  });

  it('leaves a first key-store failure retryable without publishing the installation seed', async () => {
    const { store } = memoryKeyStore();
    store.set.mockRejectedValueOnce(new Error('private test provider detail'));
    await expect(boot({ vaultKeyStore: store })).rejects.toMatchObject({
      code: 'local_password_policy_unavailable',
      message: expect.not.stringContaining('private test provider detail'),
    });
    await expect(
      access(
        join(options.dataDirectory as string, 'secrets', 'application.secret'),
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    const { runtime } = await boot({ vaultKeyStore: store });
    expect(Boolean(policyOf(runtime).pepper)).toBe(true);
  });

  it('refuses opt-in over existing credentials and leaves the explicit legacy policy available', async () => {
    const { store } = memoryKeyStore();
    const explicitPolicy = { allowUnpepperedPasswords: true };
    const previous = await boot({
      localPasswordPolicy: undefined,
      passwordPolicy: explicitPolicy,
      vaultKeyStore: store,
    });
    await claim(previous);
    await close(previous.runtime);
    await expect(boot({ vaultKeyStore: store })).rejects.toMatchObject({
      code: 'local_password_policy_unavailable',
    });
    expect(store.set).not.toHaveBeenCalled();
    const reopened = await boot({
      localPasswordPolicy: undefined,
      passwordPolicy: explicitPolicy,
      vaultKeyStore: store,
    });
    const service = await PasswordCredentialService.create({
      db: reopened.runtime.db,
      password: reopened.runtime.getPasswordPolicy?.() ?? undefined,
    });
    await expect(
      service.signIn({
        identifier: OWNER_EMAIL,
        password: OWNER_PASSWORD,
        tenantId: 'unique-active-membership',
      }),
    ).resolves.toMatchObject({ authMethod: 'password' });
  });

  it('requires both approved restore custody and the original key store', async () => {
    const { store } = memoryKeyStore();
    const other = memoryKeyStore();
    const initial = await boot({ vaultKeyStore: store });
    const owner = await claim(initial);
    const policy = policyOf(initial.runtime);
    const source = initial.runtime.paths.root;
    const database = initial.runtime.paths.database;
    await close(initial.runtime);
    expect((await readFile(database)).includes(policy.pepper ?? '')).toBe(
      false,
    );

    const dataDirectory = join(root, 'restored');
    await cp(source, dataDirectory, { recursive: true });
    await chmod(dataDirectory, 0o700);
    await expect(
      boot({ dataDirectory, vaultKeyStore: store }),
    ).rejects.toMatchObject({
      code: 'installation_unverified',
    });
    await retireInstallation(options);
    const { appId, sourceRoot } = options;
    await restoreInstallation({
      appId,
      sourceRoot,
      dataDirectory,
      originRetired: true,
    });
    await expect(
      boot({ dataDirectory, vaultKeyStore: other.store }),
    ).rejects.toMatchObject({
      code: 'local_password_policy_unavailable',
    });
    expect(other.store.set).not.toHaveBeenCalled();

    const approved = await boot({ dataDirectory, vaultKeyStore: store });
    expect(policyOf(approved.runtime).pepper === policy.pepper).toBe(true);
    await expect(signIn(approved.runtime)).resolves.toMatchObject({
      userId: owner.userId,
    });
    expect(store.set).toHaveBeenCalledTimes(1);
  });
});
