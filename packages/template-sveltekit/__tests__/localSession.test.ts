import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import {
  SessionCollection,
  UserCollection,
  UserStatus,
} from '@happyvertical/smrt-users';
import { expect, it, vi } from 'vitest';
import { localSessionSeconds, renewingOwnerLink } from '../host/local-session.js';

const YEAR = 365 * 24 * 60 * 60;

it('gives only the desktop app a session that does not time out', () => {
  expect(localSessionSeconds({})).toBeUndefined();
  expect(
    localSessionSeconds({ SMRT_DESKTOP_OWNER_LINK_SECRET: 'launch' }),
  ).toBeGreaterThan(YEAR);
});

it('renews the owner session at launch, and nobody else’s', async () => {
  const db = await getTestDatabase({});
  const user = await (await UserCollection.create({ db })).create({
    email: `${randomUUID()}@test.invalid`,
    status: UserStatus.ACTIVE,
  });
  await user.save();
  const sessions = await SessionCollection.create({ db });
  const mint = () =>
    sessions.createSession({ userId: user.id as string, ttl: 3600 });
  const launch = async (
    created: Awaited<ReturnType<typeof mint>>,
    options: {
      status?: number;
      owner?: boolean;
      seconds?: number;
      cookie?: string;
    } = {},
  ) => {
    const sessionId = created.session.id as string;
    const set = vi.fn();
    const response = new Response(null, { status: options.status ?? 302 });
    const link = renewingOwnerLink({
      link: async () => response,
      runtime: {
        database: async () => db,
        sessionCookie: {
          name: 'sid',
          path: '/',
          sameSite: 'lax',
          maxAgeSeconds: 1,
        },
      } as never,
      isOwner: async () => options.owner ?? true,
      seconds: () => ('seconds' in options ? options.seconds : 2 * YEAR),
    });
    expect(
      await link({
        url: new URL('http://127.0.0.1:4141/api/_runtime/owner-link'),
        locals: { sessionId, tenantId: 'tenant', user: { id: user.id } },
        cookies: { get: () => options.cookie ?? created.token, set },
      } as never),
    ).toBe(response);
    const stored = await sessions.get(sessionId);
    const left =
      (new Date(stored?.expiresAt as never).getTime() - Date.now()) / 1000;
    return { set, left };
  };

  const session = await mint();
  const renewed = await launch(session);
  expect(renewed.left).toBeGreaterThan(YEAR);
  expect(renewed.set).toHaveBeenCalledWith(
    'sid',
    session.token,
    expect.objectContaining({ httpOnly: true, secure: false, maxAge: 2 * YEAR }),
  );
  for (const refused of [
    { status: 403 },
    { owner: false },
    { seconds: undefined },
    // The link signed somebody in anew: that cookie is left as it is.
    { cookie: (await mint()).token },
  ]) {
    const { left, set } = await launch(await mint(), refused);
    expect(left).toBeLessThan(3601);
    expect(set).not.toHaveBeenCalled();
  }
});
