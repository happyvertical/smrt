// The owner's look: owner only, validated, saved, and the saved choice wins
// over the product's default theme on the next read.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mountAppearanceRoutes } from '../lib/server/appearance.ts';
import { openShell, type ShellHarness } from '../lib/server/test-support.ts';

const routes = mountAppearanceRoutes({ SMRT_APP_SHELL_THEME: 'material' });
let h: ShellHarness;
beforeAll(async () => {
  h = await openShell();
});
afterAll(async () => {
  await h.close();
});

const ORIGIN = 'http://localhost:5173';
type Who = { id: string; tenantId: string } | null;
async function call(who: Who, method: 'GET' | 'PUT', body?: unknown) {
  const url = new URL('/api/shell/appearance', ORIGIN);
  const event = {
    request: new Request(url, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    url,
    params: {},
    locals: who
      ? { user: { id: who.id }, tenantId: who.tenantId, permissions: [] }
      : { user: null, tenantId: null, permissions: [] },
  } as never;
  const res = await (method === 'GET' ? routes.state : routes.save)(event);
  return {
    status: res.status,
    body: (await res.json()) as Record<string, any>,
  };
}

describe('appearance', () => {
  it('owner only', async () => {
    expect((await call(null, 'GET')).status).toBe(401);
    expect((await call(h.member, 'GET')).status).toBe(403);
    expect((await call(null, 'PUT', { theme: 'glass' })).status).toBe(401);
    expect((await call(h.member, 'PUT', { theme: 'glass' })).status).toBe(403);
  });

  it('starts on the product default theme and the computer’s scheme', async () => {
    expect((await call(h.owner, 'GET')).body).toEqual({
      preset: 'material',
      colorScheme: 'system',
      palette: null,
      saved: false,
    });
  });

  it('refuses anything that is not a preset or scheme name', async () => {
    expect((await call(h.owner, 'PUT', { theme: 'neon' })).status).toBe(400);
    expect((await call(h.owner, 'PUT', { colorScheme: 'sepia' })).status).toBe(
      400,
    );
    expect((await call(h.owner, 'PUT', { palette: 'a b;' })).status).toBe(400);
    expect((await call(h.owner, 'PUT', {})).status).toBe(400);
    expect((await call(h.owner, 'GET')).body.saved).toBe(false);
  });

  it('a saved look wins over the product default, one part at a time', async () => {
    expect((await call(h.owner, 'PUT', { theme: 'glass' })).body).toEqual({
      preset: 'glass',
      colorScheme: 'system',
      palette: null,
      saved: true,
    });
    expect((await call(h.owner, 'PUT', { colorScheme: 'dark' })).body).toEqual({
      preset: 'glass',
      colorScheme: 'dark',
      palette: null,
      saved: true,
    });
    expect((await call(h.owner, 'GET')).body.preset).toBe('glass');
  });

  it('saves a palette pick alongside the look', async () => {
    const res = await call(h.owner, 'PUT', { palette: 'teal' });
    expect(res.body).toMatchObject({
      preset: 'glass',
      colorScheme: 'dark',
      palette: 'teal',
      saved: true,
    });
    expect((await call(h.owner, 'GET')).body.palette).toBe('teal');
  });

  it('a null palette clears the pick (back to the product default colour)', async () => {
    await call(h.owner, 'PUT', { palette: 'teal' });
    const res = await call(h.owner, 'PUT', { palette: null });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ palette: null, saved: true });
    expect((await call(h.owner, 'GET')).body.palette).toBeNull();
  });
});
