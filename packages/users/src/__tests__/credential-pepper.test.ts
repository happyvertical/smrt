/**
 * The pepper is mandatory, and hashes stored before one was configured still
 * sign in once and are then rehashed with it.
 */

import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembershipCollection } from '../collections/MembershipCollection.js';
import { UsersPasswordCredentialCollection } from '../collections/PasswordCredentialCollection.js';
import { UsersPinCredentialCollection } from '../collections/PinCredentialCollection.js';
import { RoleCollection } from '../collections/RoleCollection.js';
import { SessionCollection } from '../collections/SessionCollection.js';
import { TenantCollection } from '../collections/TenantCollection.js';
import { UserCollection } from '../collections/UserCollection.js';
import { provisionPasswordOwner } from '../operator.js';
import { hashSecret, verifySecretHash } from '../services/credential-hash.js';
import {
  DeviceCredentialError,
  DeviceCredentialPolicyError,
  DeviceCredentialService,
  type PinPolicyOptions,
} from '../services/DeviceCredentialService.js';
import { LoginRateLimitError } from '../services/LoginAttemptLimiter.js';
import {
  PasswordCredentialError,
  PasswordCredentialService,
  type PasswordPolicyOptions,
} from '../services/PasswordCredentialService.js';
import {
  createDeviceCredentialHandlers,
  createPasswordCredentialHandlers,
} from '../sveltekit/index.js';

/** Cost of every scrypt derivation, in order. */
const derived = vi.hoisted(() => [] as number[]);

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return {
    ...actual,
    scrypt: (...args: Parameters<typeof actual.scrypt>) => {
      const { N = 0, r = 0, p = 0 } = args[3];
      derived.push(N * r * p);
      return actual.scrypt(...args);
    },
  };
});

const SCRYPT = { N: 2 ** 10, r: 8, p: 1 };
const PEPPER = 'a persistent server secret';
const PASSWORD = 'correct horse battery';
const LEGACY_PIN = '2580';
const PGLITE = process.env.SMRT_TEST_PGLITE === '1';
const MISSING = [undefined, '', '   '];

describe('credential peppers', () => {
  let db: DatabaseInterface;
  let passwordRows: UsersPasswordCredentialCollection;
  let pinRows: UsersPinCredentialCollection;
  let userId: string;
  let tenantId: string;
  let deviceToken: string;

  const passwordService = (
    password: PasswordPolicyOptions = { pepper: PEPPER },
    maxAttempts = 20,
  ) =>
    PasswordCredentialService.create({
      db,
      password: { scrypt: SCRYPT, ...password },
      limiter: { maxAttempts, windowSeconds: 60, audit: false },
    });
  const pinService = (
    pin: PinPolicyOptions = { pepper: PEPPER },
    maxAttempts = 20,
  ) =>
    DeviceCredentialService.create({
      db,
      pin: { scrypt: SCRYPT, ...pin },
      limiter: { maxAttempts, windowSeconds: 60, audit: false },
      assertEnrolledDevice: async () => true,
    });
  const signIn = (
    service: PasswordCredentialService,
    password = PASSWORD,
    identifier = 'pat@example.com',
  ) => service.signIn({ identifier, password, tenantId });
  const pinSignIn = (
    service: DeviceCredentialService,
    pin = LEGACY_PIN,
    id = userId,
  ) => service.signInWithPin({ deviceToken, userId: id, pin });
  const storePassword = async (pepper: string) =>
    passwordRows.insertIfAbsent(userId, {
      passwordHash: await hashSecret(PASSWORD, pepper, SCRYPT),
      mustChange: false,
      rotatedAt: new Date(),
      rotatedBy: 'self',
    });
  const storePin = async (pepper: string, mustReset = false) =>
    pinRows.upsertForUser(userId, {
      pinHash: await hashSecret(LEGACY_PIN, pepper, SCRYPT),
      mustReset,
      rotatedAt: new Date(),
      rotatedBy: 'admin',
    });
  /** The derivation costs one refused or accepted attempt spends. */
  const work = async (attempt: () => Promise<unknown>) => {
    derived.length = 0;
    await attempt().catch(() => undefined);
    return [...derived];
  };

  beforeEach(async () => {
    db = await getTestDatabase(PGLITE ? { type: 'pglite' } : {});
    const options = { db };
    passwordRows = await UsersPasswordCredentialCollection.create(options);
    pinRows = await UsersPinCredentialCollection.create(options);
    const users = await UserCollection.create(options);
    const tenant = await (await TenantCollection.create(options)).create({
      name: 'Shop',
    });
    await tenant.save();
    tenantId = tenant.id as string;
    const role = await (await RoleCollection.create(options)).create({
      name: 'Operator',
    });
    await role.save();
    const memberships = await MembershipCollection.create(options);
    const addUser = async (email: string) => {
      const user = await users.create({ email });
      await user.save();
      const membership = await memberships.create({
        userId: user.id as string,
        tenantId,
        roleId: role.id as string,
      });
      await membership.save();
      return user.id as string;
    };
    userId = await addUser('pat@example.com');
    const { token } = await (
      await SessionCollection.create(options)
    ).createSession({
      userId: await addUser('tablet@example.com'),
      tenantId,
      authMethod: 'terminal',
    });
    deviceToken = token;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.close?.();
  });

  describe('configuration', () => {
    it.each(MISSING)('refuses to start with pepper %j', (pepper) => {
      const assertEnrolledDevice = async () => true;
      const password = /password\.allowUnpepperedPasswords/u;
      const pin = /pin\.allowUnpepperedPins/u;
      expect(
        () => new PasswordCredentialService({ password: { pepper } }),
      ).toThrow(password);
      expect(() =>
        createPasswordCredentialHandlers({ db, password: { pepper } }),
      ).toThrow(password);
      expect(
        () =>
          new DeviceCredentialService({
            assertEnrolledDevice,
            pin: { pepper },
          }),
      ).toThrow(pin);
      expect(() =>
        createDeviceCredentialHandlers({
          db,
          assertEnrolledDevice,
          pin: { pepper },
        }),
      ).toThrow(pin);
    });

    it('refuses to start with no policy at all, and to provision an owner', async () => {
      expect(() => new PasswordCredentialService({})).toThrow(/pepper/u);
      expect(
        () =>
          new DeviceCredentialService({
            assertEnrolledDevice: async () => true,
          }),
      ).toThrow(/pepper/u);
      await expect(
        PasswordCredentialService.preparePasswordHash(PASSWORD, {
          id: userId,
          email: '',
          emailKey: null,
          username: null,
          usernameKey: null,
        }),
      ).rejects.toThrow(/pepper/u);
      await expect(
        provisionPasswordOwner(db, {
          tenantId,
          tenantName: 'Shop',
          userId,
          email: 'pat@example.com',
          password: PASSWORD,
        }),
      ).rejects.toThrow(/allowUnpepperedPasswords/u);
    });

    it('takes only a literal true as the opt-out, which a blank pepper does not get', () => {
      for (const password of [
        { allowUnpepperedPasswords: 'yes' as never },
        { allowUnpepperedPasswords: true, pepper: '  ' },
      ]) {
        expect(() => new PasswordCredentialService({ password })).toThrow(
          /pepper/u,
        );
      }
    });

    it('signs in without a pepper only after the explicit opt-out', async () => {
      await storePassword('');
      await storePin('');
      const passwords = await passwordService({
        allowUnpepperedPasswords: true,
      });
      const pins = await pinService({ allowUnpepperedPins: true });
      expect((await signIn(passwords)).userId).toBe(userId);
      expect((await pinSignIn(pins)).userId).toBe(userId);
      // One derivation: there is no second form to look for.
      expect(await work(() => signIn(passwords, 'wrong password'))).toEqual([
        2 ** 13,
      ]);
    });
  });

  describe('hashes made before the pepper', () => {
    it('verifies a password once and rehashes it with the pepper', async () => {
      const before = await storePassword('');
      const service = await passwordService();
      expect((await signIn(service)).userId).toBe(userId);
      const after = await passwordRows.findByUserId(userId);
      const hash = after?.passwordHash as string;
      expect(await verifySecretHash(PASSWORD, PEPPER, hash)).toBe(true);
      expect(await verifySecretHash(PASSWORD, '', hash)).toBe(false);
      // The password did not change, only its encoding.
      expect(after?.version).toBe(before?.version);
      expect(after?.rotatedBy).toBe('self');

      expect((await signIn(service)).userId).toBe(userId);
      expect((await passwordRows.findByUserId(userId))?.passwordHash).toBe(
        hash,
      );
    });

    it('verifies a short PIN once, rehashes it, and keeps its reset flag', async () => {
      const before = await storePin('', true);
      const service = await pinService();
      expect((await pinSignIn(service)).mustReset).toBe(true);
      const after = await pinRows.findByUserId(userId);
      const hash = after?.pinHash as string;
      expect(await verifySecretHash(LEGACY_PIN, PEPPER, hash)).toBe(true);
      expect(await verifySecretHash(LEGACY_PIN, '', hash)).toBe(false);
      expect(after?.version).toBe(before.version);
      expect(after?.mustReset).toBe(true);
      expect((await pinSignIn(service)).userId).toBe(userId);
    });

    it('rehashes on step-up too', async () => {
      await storePassword('');
      const { session } = await (
        await SessionCollection.create({ db })
      ).createSession({ userId, tenantId, authMethod: 'oidc' });
      await (await passwordService()).stepUp({
        sessionId: session.id as string,
        password: PASSWORD,
      });
      const hash = (await passwordRows.findByUserId(userId))
        ?.passwordHash as string;
      expect(await verifySecretHash(PASSWORD, PEPPER, hash)).toBe(true);
    });

    it('leaves the stored hash alone after a wrong secret', async () => {
      const password = await storePassword('');
      const pin = await storePin('');
      await expect(
        signIn(await passwordService(), 'wrong password'),
      ).rejects.toBeInstanceOf(PasswordCredentialError);
      await expect(
        pinSignIn(await pinService(), '1379'),
      ).rejects.toBeInstanceOf(DeviceCredentialError);
      expect((await passwordRows.findByUserId(userId))?.passwordHash).toBe(
        password?.passwordHash,
      );
      expect((await pinRows.findByUserId(userId))?.pinHash).toBe(pin.pinHash);
    });

    it('never overwrites a credential changed since it was verified', async () => {
      const pin = await storePin('');
      const replacement = await hashSecret('864219', PEPPER, SCRYPT);
      await pinRows.upsertForUser(userId, {
        pinHash: replacement,
        mustReset: false,
        rotatedAt: new Date(),
        rotatedBy: 'admin',
      });
      expect(
        await pinRows.replaceHashIfUnchanged(userId, pin.pinHash, 'stale'),
      ).toBe(false);
      expect((await pinRows.findByUserId(userId))?.pinHash).toBe(replacement);
    });

    it('accepts overlapping first sign-ins', async () => {
      await storePassword('');
      await storePin('');
      const passwords = await passwordService();
      const pins = await DeviceCredentialService.create({
        db,
        pin: { scrypt: SCRYPT, pepper: PEPPER },
        singleOccupant: false,
        assertEnrolledDevice: async () => true,
      });
      const results = await Promise.all([
        signIn(passwords),
        signIn(passwords),
        pinSignIn(pins),
        pinSignIn(pins),
      ]);
      expect(results.map((result) => result.userId)).toEqual(
        Array(4).fill(userId),
      );
    });

    it('still signs in when the rehash cannot be written', async () => {
      await storePin('');
      const service = await pinService();
      vi.spyOn(
        UsersPinCredentialCollection.prototype,
        'replaceHashIfUnchanged',
      ).mockRejectedValue(new Error('disk full'));
      expect((await pinSignIn(service)).userId).toBe(userId);
    });
  });

  describe('attempt limits and work', () => {
    it('spends the same work on a wrong secret whatever is stored', async () => {
      const passwords = await passwordService();
      const pins = await pinService();
      const absent = await work(() => signIn(passwords, 'wrong password'));
      const absentPin = await work(() => pinSignIn(pins, '1379'));
      expect(absent).toEqual([2 ** 13, 2 ** 13]);
      expect(absentPin).toEqual([2 ** 13, 2 ** 13]);
      expect(
        await work(() => signIn(passwords, 'wrong', 'nobody@example.com')),
      ).toEqual(absent);

      await storePassword('');
      await storePin('');
      expect(await work(() => signIn(passwords, 'wrong password'))).toEqual(
        absent,
      );
      expect(await work(() => pinSignIn(pins, '1379'))).toEqual(absentPin);

      // Signing in upgrades both; a wrong secret still costs the same.
      await signIn(passwords);
      await pinSignIn(pins);
      expect(await work(() => signIn(passwords, 'wrong password'))).toEqual(
        absent,
      );
      expect(await work(() => pinSignIn(pins, '1379'))).toEqual(absentPin);
    });

    it('counts one attempt per request, not one per derivation', async () => {
      await storePassword('');
      await storePin('');
      const passwords = await passwordService({ pepper: PEPPER }, 3);
      const pins = await pinService({ pepper: PEPPER }, 3);
      for (let attempt = 0; attempt < 3; attempt++) {
        await expect(
          signIn(passwords, 'wrong password'),
        ).rejects.toBeInstanceOf(PasswordCredentialError);
        await expect(pinSignIn(pins, '1379')).rejects.toBeInstanceOf(
          DeviceCredentialError,
        );
      }
      await expect(signIn(passwords)).rejects.toBeInstanceOf(
        LoginRateLimitError,
      );
      await expect(pinSignIn(pins)).rejects.toBeInstanceOf(LoginRateLimitError);
    });
  });

  it('requires six digits of a new PIN by default', async () => {
    const service = await pinService();
    const actor = {
      user: { id: userId } as never,
      membership: null,
      permissions: [],
      tenantId,
      sessionId: 'browser',
      authMethod: 'oidc' as const,
      parent: null,
    };
    await expect(
      service.setPin({ actor, userId, pin: '25804' }),
    ).rejects.toBeInstanceOf(DeviceCredentialPolicyError);
    await service.setPin({ actor, userId, pin: '258046' });
    expect((await pinSignIn(service, '258046')).userId).toBe(userId);
    // A host that caps PINs below the default must choose its own minimum.
    await expect(pinService({ pepper: PEPPER, maxLength: 4 })).rejects.toThrow(
      /minLength/u,
    );
  });
});
