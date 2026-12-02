import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { M } from '../../i18n/messages.js';
import { spanishMessages } from '../../i18n/spanish.js';

const fakes = vi.hoisted(() => ({
  api: vi.fn(),
  setupCode: 'setup_invalid_input',
  desktop: false,
  profile: 'local',
}));
vi.mock('#lib/server/smrt.js', () => ({ runtime: {} }));
vi.mock('#lib/server/desktop.js', () => ({
  isDesktopWrapper: () => fakes.desktop,
}));
vi.mock('#lib/server/host.js', () => ({
  shellProfile: async () => fakes.profile,
  getConfiguredSessionCookieName: () => undefined,
}));
vi.mock('@happyvertical/smrt-app-runtime/sveltekit', async (original) => {
  const actual =
    await original<
      typeof import('@happyvertical/smrt-app-runtime/sveltekit')
    >();
  return {
    ...actual,
    createOwnerSetupPage: (
      _runtime: unknown,
      options: { messages: Record<string, string> },
    ) => ({
      actions: {
        default: async () => ({
          status: fakes.setupCode === 'setup_conflict' ? 409 : 400,
          data: {
            code: fakes.setupCode,
            message: options.messages[fakes.setupCode],
          },
        }),
      },
      load: async () => ({ available: true }),
    }),
  };
});
vi.mock('#lib/ui/api.js', async (original) => ({
  ...(await original<typeof import('../ui/api.js')>()),
  api: fakes.api,
}));

import { load as reportLoad } from '../../routes/reports/[name]/+page.server.js';
import {
  actions as setup,
  load as setupLoad,
} from '../../routes/setup/+page.server.js';
import { ApiError } from '../ui/api.js';
import { callerOf, errorResponse, loadError, nativeText } from './http.js';
import { PolicyError, requireOwner, setOwnerCheck } from './owner.js';

function event(locale = 'en') {
  return {
    url: new URL('https://app.test/setup'),
    request: new Request('https://app.test/setup'),
    cookies: { get: () => undefined },
    locals: {
      user: undefined as { id: string } | undefined,
      tenantId: 'verified',
      i18n: {
        messages:
          locale === 'es'
            ? Object.fromEntries(
                Object.entries(spanishMessages).map(([k, v]) => [
                  M[k as keyof typeof M],
                  v,
                ]),
              )
            : {},
      },
    },
  };
}
beforeEach(() => {
  fakes.profile = 'local';
  fakes.setupCode = 'setup_invalid_input';
  setOwnerCheck(async () => false);
});
afterEach(() => setOwnerCheck(null));
describe('native policy and setup captions', () => {
  it.each([
    'en',
    'es',
    'en',
  ])('localizes only factory-provenance policy errors %s', async (locale) => {
    const e = event(locale);
    await expect(callerOf(e)).rejects.toMatchObject({
      status: 401,
      presentation: 'sign_in',
    });
    setOwnerCheck(async () => true);
    const allowed = { id: 'owner', tenantId: 'verified' };
    expect(await requireOwner(allowed)).toBe(allowed);
    setOwnerCheck(async () => false);
    let missing: unknown;
    try {
      await requireOwner(null);
    } catch (cause) {
      missing = cause;
    }
    await expect(loadError(missing, e)).rejects.toMatchObject({
      status: 401,
      body: { message: await nativeText(e, 'app_shell.native.policy.sign_in') },
    });
    expect(await errorResponse(missing).json()).toEqual({
      error: 'sign in first',
    });
    let denied: unknown;
    try {
      await requireOwner({ id: 'u', tenantId: 'verified' });
    } catch (cause) {
      denied = cause;
    }
    await expect(loadError(denied, e)).rejects.toMatchObject({
      status: 403,
      body: {
        message: await nativeText(e, 'app_shell.native.policy.owner_only'),
      },
    });
    for (const raw of [
      'sign in first',
      'only the owner can do this',
      '{raw} app_shell.native.policy.sign_in $',
    ])
      await expect(
        loadError(new PolicyError(403, raw), e),
      ).rejects.toMatchObject({ status: 403, body: { message: raw } });
    await expect(
      loadError(
        new PolicyError(403, 'only the owner can do this', false as never),
        e,
      ),
    ).rejects.toMatchObject({
      body: { message: 'only the owner can do this' },
    });
    await expect(
      loadError(new PolicyError(403, 'literal {raw}', 'custom' as never), e),
    ).rejects.toMatchObject({ body: { message: 'literal {raw}' } });
    const custom = new Error('sign in first');
    await expect(loadError(custom, e)).rejects.toBe(custom);
  });
  it.each([
    'en',
    'es',
    'en',
  ])('supplies existing setup code captions without changing status or code %s', async (locale) => {
    const e = event(locale);
    for (const code of [
      'setup_invalid_input',
      'setup_invalid',
      'setup_conflict',
    ]) {
      fakes.setupCode = code;
      expect(await setup.default(e as never)).toEqual({
        status: code === 'setup_conflict' ? 409 : 400,
        data: {
          code,
          message: await nativeText(
            e,
            `app_shell.native.setup.${code}` as keyof typeof M,
          ),
        },
      });
    }
    fakes.profile = 'cloud';
    await expect(setupLoad(e as never)).rejects.toMatchObject({
      status: 404,
      body: {
        message: await nativeText(e, 'app_shell.native.setup.not_found'),
      },
    });
  });
});

it.each([
  'en',
  'es',
  'en',
])('keeps report identity and custom API errors while presenting owned native feedback %s', async (locale) => {
  const e = event(locale);
  e.locals.user = { id: 'owner' };
  setOwnerCheck(async () => true);
  const reports: Record<string, unknown> = {};
  const reportEvent = {
    ...e,
    params: { name: 'raw{report}' },
    depends: vi.fn(),
    fetch: vi.fn(),
    parent: async () => ({ description: { mode: 'live', reports } }),
  };
  const call = () =>
    (reportLoad as (e: unknown) => Promise<unknown>)(reportEvent);
  await expect(call()).rejects.toMatchObject({
    status: 404,
    body: { message: await nativeText(e, 'app_shell.native.report.missing') },
  });
  reports['raw{report}'] = { label: 'Raw {report}' };
  for (const status of [401, 403]) {
    fakes.api.mockRejectedValueOnce(new ApiError(status, 'raw custom denial'));
    await expect(call()).rejects.toMatchObject({
      status,
      body: {
        message: await nativeText(e, 'app_shell.native.report.owner_required'),
      },
    });
  }
  fakes.api.mockRejectedValueOnce(
    new ApiError(500, 'This report could not run. Try again.'),
  );
  expect(await call()).toMatchObject({
    name: 'raw{report}',
    problem: 'This report could not run. Try again.',
  });
  fakes.api.mockRejectedValueOnce(new Error('do not leak'));
  expect(await call()).toMatchObject({
    problem: await nativeText(e, 'app_shell.native.report.failed'),
  });
  fakes.api.mockResolvedValueOnce({
    data: { rows: [{ id: 'raw{id}', value: '{literal}' }] },
  });
  expect(await call()).toMatchObject({
    name: 'raw{report}',
    result: { rows: [{ id: 'raw{id}', value: '{literal}' }] },
  });
});
