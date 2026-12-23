import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VerifiedSmsEndpointCollection } from '../collections/VerifiedSmsEndpointCollection.js';
import {
  type ExternalSmsVerification,
  VerifiedSmsEndpoint,
  type VerifiedSmsEndpointAttempt,
  VerifiedSmsEndpointService,
} from '../index.js';
import { seedVerifiedSmsIdentity } from './helpers/verified-sms-identity.js';

const number = '+12025550101';
const otherNumber = '+12025550102';
const proof = 'synthetic-proof-that-must-not-persist';
const epoch = 1_800_000_000_000;

describe('verified SMS endpoint authority', () => {
  let db: DatabaseInterface;
  let identity: Awaited<ReturnType<typeof seedVerifiedSmsIdentity>>;
  let now: number;
  let verify: ReturnType<
    typeof vi.fn<
      (request: {
        attempt: VerifiedSmsEndpointAttempt;
        evidence: string;
      }) => Promise<boolean>
    >
  >;
  let authorizeResolution: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  let service: VerifiedSmsEndpointService<string>;

  function actor<T>(run: () => Promise<T>) {
    return withTenant(
      { tenantId: identity.tenantId, userId: identity.userId },
      run,
    );
  }

  function resolve(revision: string) {
    return withTenant({ tenantId: identity.buyerTenantId }, () =>
      service.resolve({
        tenantId: identity.tenantId,
        deliveryTenantId: identity.buyerTenantId,
        userId: identity.userId,
        profileId: identity.profileId,
        revision,
      }),
    );
  }

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    identity = await seedVerifiedSmsIdentity(db, 'supplier');
    now = epoch;
    verify = vi.fn(
      async ({ attempt, evidence }) =>
        evidence === `${proof}:${attempt.revision}:${attempt.destination}`,
    );
    authorizeResolution = vi.fn(async () => true);
    service = new VerifiedSmsEndpointService({
      db,
      now: () => new Date(now),
      verify,
      authorizeResolution,
      attemptTtlMs: 5_000,
      verificationTtlMs: 10_000,
    });
  });

  afterEach(async () => {
    await db.close?.();
  });

  function confirm(
    attempt: VerifiedSmsEndpointAttempt,
    evidence = `${proof}:${attempt.revision}:${attempt.destination}`,
  ) {
    return actor(() =>
      service.confirm({ revision: attempt.revision, evidence }),
    );
  }

  it('uses the exact stored reference for a single external proof check', async () => {
    const check = vi.fn<ExternalSmsVerification<string>['verify']>(
      ({ attempt, reference, evidence }) =>
        evidence === proof
          ? {
              ...reference,
              channel: 'sms',
              status: 'verified',
              destination: attempt.destination,
            }
          : null,
    );
    const external = new VerifiedSmsEndpointService<string>({
      db,
      verify,
      authorizeResolution,
      now: () => new Date(now),
      externalVerification: {
        start: ({ revision }) => ({
          provider: 'test-sms',
          verificationProfileId: 'test-profile',
          attemptId: revision,
        }),
        verify: check,
      },
    });
    const first = await actor(() =>
      external.beginExternal({ destination: number }),
    );
    await expect(confirm(first)).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
    expect(verify).not.toHaveBeenCalled();
    await expect(
      actor(() =>
        external.confirmExternal({
          revision: first.revision,
          evidence: 'uncertain',
        }),
      ),
    ).rejects.toThrow('SMS endpoint verification was refused');
    await expect(
      actor(() =>
        external.confirmExternal({ revision: first.revision, evidence: proof }),
      ),
    ).rejects.toThrow('SMS endpoint verification was refused');
    expect(check).toHaveBeenCalledExactlyOnceWith({
      attempt: first,
      reference: {
        provider: 'test-sms',
        verificationProfileId: 'test-profile',
        attemptId: first.revision,
      },
      evidence: 'uncertain',
    });

    const second = await actor(() =>
      external.beginExternal({ destination: otherNumber }),
    );
    await expect(
      actor(() =>
        external.confirmExternal({
          revision: second.revision,
          evidence: proof,
        }),
      ),
    ).resolves.toMatchObject({
      ...identity.subject,
      destination: otherNumber,
      revision: second.revision,
    });
    expect(await resolve(second.revision)).toMatchObject({
      destination: otherNumber,
    });
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('binds only the exact evidence, protects foreign resolution and never stores raw evidence', async () => {
    const attempt = await actor(() => service.begin({ destination: number }));
    expect(attempt).toMatchObject({
      ...identity.subject,
      destination: number,
      channel: 'sms',
    });
    expect(await resolve(attempt.revision)).toBeNull();
    await expect(confirm(attempt, 'other attempt')).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
    const result = await confirm(attempt);
    expect(result).toMatchObject({
      ...identity.subject,
      destination: number,
      revision: attempt.revision,
    });
    expect(await resolve(attempt.revision)).toEqual(result);
    authorizeResolution.mockClear();
    expect(
      await actor(() =>
        service.resolve({
          ...identity.subject,
          deliveryTenantId: identity.buyerTenantId,
          revision: attempt.revision,
        }),
      ),
    ).toBeNull();
    expect(authorizeResolution).not.toHaveBeenCalled();
    authorizeResolution.mockResolvedValue(false);
    expect(await resolve(attempt.revision)).toBeNull();
    await expect(confirm(attempt)).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
    expect(
      JSON.stringify(
        (await db.query('SELECT * FROM verified_sms_endpoints')).rows,
      ),
    ).not.toContain(proof);
  });

  it('refuses old evidence when the destination changes away and back, on expiration, and after revocation', async () => {
    const original = await actor(() => service.begin({ destination: number }));
    await actor(() => service.begin({ destination: otherNumber }));
    const current = await actor(() => service.begin({ destination: number }));
    await expect(confirm(original)).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
    await expect(
      confirm(current, `${proof}:${original.revision}:${number}`),
    ).rejects.toThrow('SMS endpoint verification was refused');
    now += 5_001;
    await expect(confirm(current)).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
    const fresh = await actor(() => service.begin({ destination: number }));
    await confirm(fresh);
    await actor(() => service.revoke());
    expect(await resolve(fresh.revision)).toBeNull();
    await expect(confirm(fresh)).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
  });

  it('rejects a delayed verifier success after the binding is replaced', async () => {
    const first = await actor(() => service.begin({ destination: number }));
    let entered = () => {};
    let finish = () => {};
    const started = new Promise<void>((done) => {
      entered = done;
    });
    const released = new Promise<void>((done) => {
      finish = done;
    });
    verify.mockImplementationOnce(async () => {
      entered();
      await released;
      return true;
    });
    const staleProof = confirm(first);
    const rejection = expect(staleProof).rejects.toThrow(
      'SMS endpoint verification was refused',
    );
    await started;
    const second = await actor(() =>
      service.begin({ destination: otherNumber }),
    );
    finish();
    await rejection;
    await confirm(second);
    expect(await resolve(second.revision)).toMatchObject({
      destination: otherNumber,
    });
  });

  it('fails closed after verification expires or canonical identity authority is lost', async () => {
    const original = await actor(() => service.begin({ destination: number }));
    await confirm(original);
    now += 10_001;
    expect(await resolve(original.revision)).toBeNull();
    const current = await actor(() => service.begin({ destination: number }));
    await confirm(current);
    await db.update(
      'memberships',
      { user_id: identity.userId, tenant_id: identity.tenantId },
      { status: 'inactive' },
    );
    expect(await resolve(current.revision)).toBeNull();
    await expect(
      actor(() => service.begin({ destination: number })),
    ).rejects.toThrow('SMS endpoint verification was refused');
  });

  it('allows one concurrent confirmation and one tenant claim on a destination', async () => {
    const alice = await actor(() => service.begin({ destination: number }));
    const concurrent = await Promise.allSettled([
      confirm(alice),
      confirm(alice),
    ]);
    expect(
      concurrent.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    const bob = await seedVerifiedSmsIdentity(db, 'other', identity.tenantId);
    await withTenant(
      { tenantId: bob.tenantId, userId: bob.userId },
      async () => {
        const attempt = await service.begin({ destination: number });
        await expect(
          service.confirm({
            revision: attempt.revision,
            evidence: `${proof}:${attempt.revision}:${number}`,
          }),
        ).rejects.toThrow('SMS endpoint verification was refused');
      },
    );
    expect(await resolve(alice.revision)).toMatchObject({
      userId: identity.userId,
    });
    const foreign = await seedVerifiedSmsIdentity(db, 'foreign');
    await withTenant(
      { tenantId: foreign.tenantId, userId: foreign.userId },
      async () => {
        const attempt = await service.begin({ destination: number });
        await expect(
          service.confirm({
            revision: attempt.revision,
            evidence: `${proof}:${attempt.revision}:${number}`,
          }),
        ).resolves.toMatchObject({ userId: foreign.userId });
      },
    );
  });

  it('keeps generated surfaces and ordinary model saves closed', async () => {
    expect(
      ObjectRegistry.getConfig(
        '@happyvertical/smrt-messages:VerifiedSmsEndpoint',
      ),
    ).toMatchObject({ api: false, cli: false, mcp: false });
    await expect(new VerifiedSmsEndpoint({ db }).save()).rejects.toThrow(
      'Verified SMS endpoints are service-owned',
    );
    await expect(new VerifiedSmsEndpoint({ db }).delete()).rejects.toThrow(
      'Verified SMS endpoints are service-owned',
    );
    await actor(async () => {
      const collection = await VerifiedSmsEndpointCollection.create({ db });
      const fields = {
        ...identity.subject,
        revision: crypto.randomUUID(),
        verifiedDestination: number,
        verifiedUntil: new Date(epoch + 5_000),
      };
      await expect(collection.create(fields)).rejects.toThrow(
        'Verified SMS endpoints are service-owned',
      );
      await expect(collection.createMany([fields])).rejects.toThrow(
        'Verified SMS endpoints are service-owned',
      );
    });
    await expect(
      withTenant({ tenantId: identity.tenantId }, () =>
        service.begin({ destination: number }),
      ),
    ).rejects.toThrow('SMS endpoint verification was refused');
  });
});
