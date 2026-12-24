// The owner's session behind a paired phone (#6447): over a real shell.db,
// and through the real phone listener to the real route. The packed test
// (`packed-start.test.ts`) runs it against the whole built server.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import {
  MembershipCollection,
  MembershipStatus,
  SessionCollection,
  SessionService,
} from '@happyvertical/smrt-users';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTicketUnverified } from '../../../../smrt-connection-ticket/src/index.ts';
import { connectPinned } from '../../../../smrt-connection-ticket/src/node.ts';
import {
  DELETE as sessionDELETE,
  GET as sessionGET,
} from '../../routes/api/mobile/session/+server.ts';
import {
  createPhoneAccessService,
  type PhoneAccessService,
} from './phone-access.ts';
import {
  createPhoneSessions,
  refusePhoneSessionCookie,
} from './phone-sessions.ts';
import { openShell, type ShellHarness } from './test-support.ts';

let h: ShellHarness;
let service: PhoneAccessService | undefined;
beforeEach(async () => {
  h = await openShell();
});
afterEach(async () => {
  await service?.close();
  service = undefined;
  await h.close();
});

const phone = { id: 'phone-1' };
const load = async (id: string | null) =>
  (await SessionService.create({ db: h.db })).loadSessionContext(id as string);

describe('the session of a paired phone', () => {
  it('is the owner’s, never expires, is kept while it works and ends with the phone', async () => {
    const phones = createPhoneSessions();
    const [id, same] = await Promise.all([
      phones.bearerFor(phone),
      phones.bearerFor(phone),
    ]);
    expect(same).toBe(id);
    expect(await phones.bearerFor(phone)).toBe(id);
    expect(await load(id)).toMatchObject({
      user: { id: h.owner.id },
      tenantId: h.owner.tenantId,
      authMethod: 'mobile',
      neverExpires: true,
    });
    const other = await phones.bearerFor({ id: 'phone-2' });
    expect(other).not.toBe(id);

    await phones.end(phone.id);
    expect(await load(id)).toBeNull();
    expect(await phones.bearerFor(phone)).toBeNull();
    // Only that phone's.
    expect(await phones.bearerFor({ id: 'phone-2' })).toBe(other);
  });

  it('is replaced when it ended some other way, because the phone is still paired', async () => {
    const phones = createPhoneSessions();
    const id = (await phones.bearerFor(phone)) as string;
    await (await SessionService.create({ db: h.db })).destroySession(id);
    const next = await phones.bearerFor(phone);
    expect(next).not.toBe(id);
    expect(await load(next)).not.toBeNull();
  });

  it('a revocation wins over a session being made', async () => {
    let revoked: Promise<void> | undefined;
    const phones = createPhoneSessions(async () => {
      // Revoked while its first session is being made.
      revoked ??= phones.end(phone.id);
      return h.db;
    });
    const made = await phones.bearerFor(phone);
    expect(made).toBeTruthy();
    await revoked;
    expect(await load(made)).toBeNull();
    expect(await phones.bearerFor(phone)).toBeNull();
  });

  it('leaves nothing of an earlier process usable, and no other session is touched', async () => {
    const before = await createPhoneSessions().bearerFor(phone);
    const sessions = await SessionService.create({ db: h.db });
    const desktop = await sessions.createSession(h.owner.id, h.owner.tenantId);
    // Revoked after a restart, before any phone connected.
    await createPhoneSessions().end(phone.id);
    expect(await load(before)).toBeNull();
    expect(await load(desktop)).not.toBeNull();
  });

  it('waits for the one owner', async () => {
    const memberships = await MembershipCollection.create({ db: h.db });
    const row = await memberships.findByUserAndTenant(
      h.owner.id,
      h.owner.tenantId,
    );
    if (!row) throw new Error('no owner');
    row.status = MembershipStatus.INACTIVE;
    await row.save();
    expect(await createPhoneSessions().bearerFor(phone)).toBeNull();
    const all = await (await SessionCollection.create({ db: h.db })).list({});
    expect(all).toEqual([]);
  });

  it('is refused as a cookie before any route runs', async () => {
    const resolve = vi.fn(async () => new Response('page'));
    const ask = (authMethod: string | null) =>
      refusePhoneSessionCookie({
        event: { locals: { authMethod }, platform: undefined } as never,
        resolve,
      });
    expect((await ask('mobile')).status).toBe(401);
    expect(resolve).not.toHaveBeenCalled();
    for (const method of ['terminal', null])
      expect(await (await ask(method)).text()).toBe('page');
  });
});

describe('GET and DELETE /api/mobile/session', () => {
  const routes: Record<string, (event: never) => unknown> = {
    GET: sessionGET as never,
    DELETE: sessionDELETE as never,
  };
  let bearers: (string | undefined)[];

  /** What adapter-node does with a request, for this one route. */
  async function app(request: IncomingMessage, response: ServerResponse) {
    bearers.push(request.headers.authorization);
    const answer = (await routes[request.method as string]({
      request: new Request('http://127.0.0.1/api/mobile/session', {
        method: request.method,
        headers: request.headers as Record<string, string>,
      }),
      platform: { req: request },
    } as never)) as Response;
    response.writeHead(answer.status);
    response.end(await answer.text());
  }

  it('answer a paired phone as the owner until it is revoked', async () => {
    bearers = [];
    service = createPhoneAccessService({
      directory: join(h.dir, 'lan'),
      handler: app as never,
      sessions: createPhoneSessions(),
      port: 0 as never,
      interfaces: () => ({
        en: [{ address: '192.168.1.20', internal: false }] as never,
      }),
    });
    const { port } = await service.update('t', { enabled: true });
    const { ticket } = await service.createTicket();
    const { pin } = readTicketUnverified(ticket);
    const send = async (method: string, path: string, more: string) => {
      const socket: Socket = await connectPinned({
        host: '127.0.0.1',
        port: port as number,
        pin,
      });
      socket.write(
        `${method} ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n${more}`,
      );
      let text = '';
      for await (const chunk of socket) text += chunk;
      return { status: Number(text.split(' ')[1]), text };
    };
    const body = JSON.stringify({ ticket, deviceName: 'Pixel' });
    const paired = await send(
      'POST',
      '/api/mobile/pair',
      `Content-Length: ${body.length}\r\n\r\n${body}`,
    );
    const token = /"accessToken":"([^"]+)"/.exec(paired.text)?.[1];
    const ask = (method = 'GET', credential = token) =>
      send(
        method,
        '/api/mobile/session',
        `Authorization: Bearer ${credential}\r\n\r\n`,
      );

    const opened = await ask();
    expect(opened.status, opened.text).toBe(200);
    expect(opened.text).toContain(`"${h.owner.id}"`);
    expect(opened.text).toContain(`"${h.owner.tenantId}"`);
    const session = bearers[0]?.replace('Bearer ', '') as string;
    // The phone never sees the session it acts with, and cannot use it.
    expect(opened.text).not.toContain(session);
    expect((await ask('GET', session)).status).toBe(401);

    // Signing out ends the session, not the pairing.
    expect((await ask('DELETE')).status).toBe(200);
    expect(await load(session)).toBeNull();
    expect((await ask()).status).toBe(200);
    const next = bearers.at(-1)?.replace('Bearer ', '') as string;
    expect(next).not.toBe(session);

    const [{ id }] = (await service.state('t')).phones;
    const reached = bearers.length;
    await service.revoke('t', id);
    expect((await ask()).status).toBe(401);
    expect(bearers).toHaveLength(reached);
    expect(await load(next)).toBeNull();
  });

  it('are a 404 for any request that did not come from the phone listener', async () => {
    const id = await createPhoneSessions().bearerFor(phone);
    for (const method of ['GET', 'DELETE'])
      for (const platform of [undefined, {}, { req: { headers: {} } }]) {
        const answer = (await routes[method]({
          request: new Request('http://127.0.0.1/api/mobile/session', {
            method,
            headers: { authorization: `Bearer ${id}` },
          }),
          platform,
        } as never)) as Response;
        expect(answer.status).toBe(404);
      }
    expect(await load(id)).not.toBeNull();
  });
});
