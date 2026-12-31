import type { Handle } from '@sveltejs/kit/hooks';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ready: vi.fn(),
  handle: vi.fn<Handle>(),
  imports: vi.fn(),
  profile: vi.fn(),
  handoff: vi.fn(),
  fresh: vi.fn(),
  install: vi.fn(),
  cleanupRemoteWorkbook: vi.fn(),
  createDrain: vi.fn(),
  closeStreams: vi.fn(),
  stopImports: vi.fn(),
  drain: vi.fn(),
  gate: vi.fn(),
  provisioning: vi.fn(),
  stopProvisioning: vi.fn(),
  settleProvisioning: vi.fn(),
  methodCode: vi.fn(),
  requestCap: vi.fn(),
  errorReporting: vi.fn(),
  servePhones: vi.fn(),
  place: vi.fn(),
  startBackups: vi.fn(),
  stopBackups: vi.fn(),
  settleRestore: vi.fn(),
  stopPhones: vi.fn(),
  registerDocuments: vi.fn(),
  startDocuments: vi.fn(),
  stopDocuments: vi.fn(),
  releaseDocuments: vi.fn(),
  env: { dev: false, building: false },
}));
// Isolate the actual owning final hook; external auth/metering hooks retain their own suites.
vi.mock('@sveltejs/kit/hooks', () => ({
  sequence: (...handlers: Handle[]) => handlers[handlers.length - 1],
}));
vi.mock('$app/env', () => mocks.env);
vi.mock('#lib/server/shutdown.js', () => ({ createDrain: mocks.createDrain }));
vi.mock('#lib/server/embed-slot.js', () => ({
  registerEmbeddedDrain: mocks.install,
}));
vi.mock('#lib/server/cloud-import.js', () => ({
  cleanupExpiredCloudWorkbookSource: mocks.cleanupRemoteWorkbook,
}));
vi.mock('#lib/server/host.js', () => ({
  shellProfile: mocks.profile,
  drainShell: mocks.drain,
}));
vi.mock('#lib/server/hosted-inference.js', () => ({
  installHostedInferenceGate: mocks.gate,
}));
vi.mock('#lib/server/request-cap.js', () => ({
  installRequestCapGate: mocks.requestCap,
}));
vi.mock('#lib/server/method-code.js', () => ({
  installMethodCodeGate: mocks.methodCode,
}));
vi.mock('#lib/server/method-runner.js', () => ({
  installMethodRunner: vi.fn(async () => undefined),
  drainMethodRunner: vi.fn(async () => 0),
}));
vi.mock('#lib/server/hosted-provisioning.js', () => ({
  installHostedProvisioning: mocks.provisioning,
  stopHostedProvisioning: mocks.stopProvisioning,
  settleHostedProvisioning: mocks.settleProvisioning,
}));
vi.mock('#lib/server/owner-handoff.js', () => ({
  ensureOwnerHandoff: mocks.handoff,
  keepOwnerHandoffFresh: mocks.fresh,
}));
vi.mock('#lib/server/backup.js', () => ({
  backupMcpTools: [],
  localPlace: mocks.place,
  startBackups: mocks.startBackups,
  stopBackups: mocks.stopBackups,
}));
vi.mock('#lib/server/documents.js', () => ({
  registerDocumentJobs: mocks.registerDocuments,
  startDocuments: mocks.startDocuments,
  stopDocuments: mocks.stopDocuments,
  releaseDocuments: mocks.releaseDocuments,
}));
vi.mock('#lib/server/backup-restore.js', () => ({
  settlePendingRestore: mocks.settleRestore,
}));
vi.mock('#lib/server/phone-access.js', () => ({
  phoneAccessMcpTools: [],
  servePhones: mocks.servePhones,
  stopPhoneAccess: mocks.stopPhones,
}));
vi.mock('#lib/server/smrt.js', () => ({
  runtime: { ready: mocks.ready, handle: mocks.handle },
}));
vi.mock('#lib/server/import-runtime.js', () => ({
  shellImports: mocks.imports,
  stopShellImports: mocks.stopImports,
}));
vi.mock('#lib/server/events.js', () => ({
  closeAllStreams: mocks.closeStreams,
}));
vi.mock('#lib/server/error-reporting.js', () => ({
  installErrorReporting: mocks.errorReporting,
}));
vi.mock('#lib/server/apps-rest.js', () => ({ appsRestHandle: mocks.handle }));

vi.mock('#lib/server/storage-metering-handle.js', () => ({
  storageMeteringHandle: mocks.handle,
}));

import { handle, init } from './hooks.server.ts';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.handle.mockImplementation(({ event, resolve }) => resolve(event));
  mocks.env.dev = false;
  mocks.env.building = false;
  mocks.profile.mockResolvedValue('local');
  mocks.registerDocuments.mockResolvedValue(undefined);
  mocks.startDocuments.mockResolvedValue(undefined);
  mocks.stopDocuments.mockResolvedValue(undefined);
  mocks.stopImports.mockResolvedValue(undefined);
});
it('waits for the documents runner when the imports cannot let their handler go yet', async () => {
  mocks.imports.mockResolvedValue({});
  mocks.createDrain.mockClear();
  await init();
  const { stopWork } = mocks.createDrain.mock.calls[0][0];
  // smrt-jobs refuses while any runner of this process still runs.
  let reading = true;
  let finish = () => {};
  mocks.stopDocuments.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = () => {
          reading = false;
          resolve();
        };
      }),
  );
  mocks.stopImports.mockReset().mockImplementation(async () => {
    if (reading) throw new Error('registration closed');
  });
  const stopping = stopWork();
  await vi.waitFor(() => expect(mocks.stopImports).toHaveBeenCalledOnce());
  finish();
  await expect(stopping).resolves.toBeUndefined();
  expect(mocks.stopImports).toHaveBeenCalledTimes(2);
  // A refusal that is not about the documents is still reported.
  mocks.stopImports.mockReset().mockRejectedValue(new Error('broken'));
  await expect(stopWork()).rejects.toThrow('broken');
  mocks.stopImports.mockReset();
});
it('serves the shell when import initialization or recovery fails and can retry imports lazily', async () => {
  const warn = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  mocks.imports.mockRejectedValueOnce(new Error('private import failure'));
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.ready).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(
    'Workbook imports are unavailable. Opening Import will try again.\n',
  );
  expect(warn.mock.calls.flat().join(' ')).not.toContain('private');
  mocks.imports.mockResolvedValue({});
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.imports).toHaveBeenCalledTimes(2);
  warn.mockRestore();
});
it('still fails closed on the runtime startup guard', async () => {
  mocks.ready.mockRejectedValueOnce(new Error('migration guard'));
  await expect(init()).rejects.toThrow('migration guard');
  expect(mocks.imports).not.toHaveBeenCalled();
});
it('starts none of the desktop-only work on the cloud profile', async () => {
  const warn = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  mocks.profile.mockResolvedValue('cloud');
  mocks.imports.mockRejectedValue(new Error('no job runner'));
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.ready).toHaveBeenCalledOnce();
  expect(mocks.imports).not.toHaveBeenCalled();
  expect(mocks.settleRestore).not.toHaveBeenCalled();
  expect(mocks.startBackups).not.toHaveBeenCalled();
  expect(mocks.handoff).not.toHaveBeenCalled();
  expect(mocks.fresh).not.toHaveBeenCalled();
  // No "imports are unavailable" warning on every hosted start.
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});
it('still starts the owner link and imports on the local profile', async () => {
  mocks.imports.mockResolvedValue({});
  await init();
  expect(mocks.handoff).toHaveBeenCalledOnce();
  expect(mocks.fresh).toHaveBeenCalledOnce();
  expect(mocks.imports).toHaveBeenCalledOnce();
});
it('settles a prepared restore before anything opens the data, and starts backups after it (#6445)', async () => {
  mocks.imports.mockResolvedValue({});
  await init();
  const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
    mock.mock.invocationCallOrder[0];
  expect(order(mocks.settleRestore)).toBeLessThan(order(mocks.ready));
  expect(order(mocks.startBackups)).toBeGreaterThan(order(mocks.ready));
  mocks.settleRestore.mockClear();
  // An operator command runs beside the app: it must not touch its data.
  vi.stubEnv('SMRT_APP_SHELL_OPERATOR', '1');
  await init();
  vi.unstubAllEnvs();
  mocks.env.building = true;
  await init();
  expect(mocks.settleRestore).not.toHaveBeenCalled();
});
it('registers the document job handler before the import runner starts, and starts its queue after (#6711)', async () => {
  mocks.imports.mockResolvedValue({});
  await init();
  const order = (mock: { mock: { invocationCallOrder: number[] } }) =>
    mock.mock.invocationCallOrder[0];
  // smrt-jobs closes handler registration once any runner has started.
  expect(order(mocks.registerDocuments)).toBeLessThan(order(mocks.imports));
  expect(order(mocks.startDocuments)).toBeGreaterThan(order(mocks.imports));
  // A queue that cannot start is said once and never stops the shell.
  const warn = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  mocks.startDocuments.mockRejectedValueOnce(new Error('private failure'));
  await init();
  expect(warn).toHaveBeenCalledWith(
    'Documents are not being read yet. The next start will try again.\n',
  );
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private failure');
  warn.mockRestore();
  // Nothing of it runs while the build analyses the routes.
  mocks.registerDocuments.mockClear();
  mocks.startDocuments.mockClear();
  mocks.env.building = true;
  await init();
  expect(mocks.registerDocuments).not.toHaveBeenCalled();
  expect(mocks.startDocuments).not.toHaveBeenCalled();
});
it('hands the ordered drain to the entries once the runtime is ready, not under vite dev or build', async () => {
  mocks.imports.mockResolvedValue({});
  const drainFn = vi.fn();
  mocks.createDrain.mockReturnValue(drainFn);
  await init();
  expect(mocks.createDrain).toHaveBeenCalledWith({
    drain: mocks.drain,
    endStreams: mocks.closeStreams,
    stopWork: expect.any(Function),
  });
  // Shutdown stops hosted provisioning's watcher and timer, then the imports.
  const { stopWork } = mocks.createDrain.mock.calls[0][0];
  await stopWork();
  expect(mocks.stopProvisioning).toHaveBeenCalledOnce();
  expect(mocks.settleProvisioning).toHaveBeenCalledOnce();
  expect(mocks.stopImports).toHaveBeenCalledOnce();
  expect(mocks.stopPhones).toHaveBeenCalledOnce();
  expect(mocks.stopBackups).toHaveBeenCalledOnce();
  // The document being read finishes, then its handler is let go (#6711).
  expect(mocks.stopDocuments).toHaveBeenCalledOnce();
  expect(mocks.releaseDocuments.mock.invocationCallOrder[0]).toBeGreaterThan(
    mocks.stopDocuments.mock.invocationCallOrder[0],
  );
  // The entry starts phone access: only it has the handler (#6447).
  expect(mocks.install).toHaveBeenCalledWith(
    drainFn,
    { run: expect.any(Function) },
    mocks.servePhones,
    {
      configureRemoteMcp: expect.any(Function),
      cleanupExpiredRemoteWorkbookSource: expect.any(Function),
    },
  );
  expect(mocks.servePhones).not.toHaveBeenCalled();
  mocks.install.mockClear();
  mocks.env.dev = true;
  await init();
  mocks.env.dev = false;
  mocks.env.building = true;
  await init();
  expect(mocks.install).not.toHaveBeenCalled();
});
it('hands the host exact cloud-only workbook cleanup independent of configuring remote MCP', async () => {
  mocks.imports.mockResolvedValue({});
  await init();
  const operations = mocks.install.mock.calls[0][3];
  const scope = { tenantId: 'tenant', userId: 'owner', appId: 'app' };
  await expect(
    operations.cleanupExpiredRemoteWorkbookSource(scope),
  ).rejects.toThrow('only in the cloud profile');
  expect(mocks.cleanupRemoteWorkbook).not.toHaveBeenCalled();
  mocks.profile.mockResolvedValue('cloud');
  mocks.cleanupRemoteWorkbook.mockResolvedValue('cleared');
  await expect(
    operations.cleanupExpiredRemoteWorkbookSource(scope),
  ).resolves.toBe('cleared');
  expect(mocks.cleanupRemoteWorkbook).toHaveBeenCalledExactlyOnceWith(
    { tenantId: scope.tenantId, id: scope.userId },
    { appId: scope.appId },
  );
  for (const status of ['absent', 'unexpired']) {
    mocks.cleanupRemoteWorkbook.mockResolvedValueOnce(status);
    await expect(
      operations.cleanupExpiredRemoteWorkbookSource(scope),
    ).resolves.toBe(status);
  }
  mocks.cleanupRemoteWorkbook.mockRejectedValueOnce(
    new Error('App unavailable'),
  );
  await expect(
    operations.cleanupExpiredRemoteWorkbookSource({
      ...scope,
      appId: 'other-app',
    }),
  ).rejects.toThrow('App unavailable');
  expect(mocks.cleanupRemoteWorkbook).toHaveBeenLastCalledWith(
    { tenantId: scope.tenantId, id: scope.userId },
    { appId: 'other-app' },
  );
});
it('registers the hosted inference gate at startup and does not start without it', async () => {
  mocks.profile.mockResolvedValue('cloud');
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.gate).toHaveBeenCalledOnce();
  mocks.gate.mockRejectedValueOnce(new Error('no kill switch table'));
  await expect(init()).rejects.toThrow('no kill switch table');
  expect(mocks.handoff).not.toHaveBeenCalled();
});
it('registers hosted provisioning after the gate, and only once the gate is in', async () => {
  mocks.profile.mockResolvedValue('cloud');
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.provisioning).toHaveBeenCalledOnce();
  expect(mocks.gate.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.provisioning.mock.invocationCallOrder[0],
  );
  mocks.provisioning.mockClear();
  mocks.gate.mockRejectedValueOnce(new Error('no kill switch table'));
  await expect(init()).rejects.toThrow('no kill switch table');
  expect(mocks.provisioning).not.toHaveBeenCalled();
});
it('installs the request cap gate in init, and does not start without it', async () => {
  mocks.profile.mockResolvedValue('cloud');
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.requestCap).toHaveBeenCalledOnce();
  mocks.requestCap.mockRejectedValueOnce(new Error('no usage tables'));
  await expect(init()).rejects.toThrow('no usage tables');
});

it('installs the method-code entitlement check after the gate, and does not start without it', async () => {
  mocks.profile.mockResolvedValue('cloud');
  await expect(init()).resolves.toBeUndefined();
  expect(mocks.methodCode).toHaveBeenCalledOnce();
  expect(mocks.gate.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.methodCode.mock.invocationCallOrder[0],
  );
  mocks.methodCode.mockRejectedValueOnce(new Error('no feature tables'));
  await expect(init()).rejects.toThrow('no feature tables');
});
it('migrate-schema mode skips the startup gate and every start-up step, and only the entry flag turns it on (#5767)', async () => {
  const flag = Symbol.for('@happyvertical/smrt-app-shell/migrate-only');
  const slot = globalThis as Record<symbol, unknown>;
  // Not by environment: a deployment cannot switch the gate off.
  process.env.SMRT_APP_SHELL_MIGRATE = '1';
  mocks.imports.mockResolvedValue({});
  await init();
  delete process.env.SMRT_APP_SHELL_MIGRATE;
  expect(mocks.ready).toHaveBeenCalledOnce();
  mocks.ready.mockClear();
  mocks.install.mockClear();
  slot[flag] = true;
  try {
    await init();
  } finally {
    delete slot[flag];
  }
  expect(mocks.ready).not.toHaveBeenCalled();
  expect(mocks.gate).toHaveBeenCalledTimes(1);
  expect(mocks.imports).toHaveBeenCalledTimes(1);
  expect(mocks.install).toHaveBeenCalledWith(undefined, {
    run: expect.any(Function),
  });
});
it('starts error reporting before the runtime gate, and not during the build analysis', async () => {
  const order: string[] = [];
  mocks.errorReporting.mockImplementation(
    async () => void order.push('errors'),
  );
  mocks.ready.mockImplementation(async () => void order.push('ready'));
  mocks.imports.mockResolvedValue({});
  await init();
  expect(order).toEqual(['errors', 'ready']);
  mocks.errorReporting.mockClear();
  mocks.env.building = true;
  await init();
  expect(mocks.errorReporting).not.toHaveBeenCalled();
});

it('transforms only document root attribute slots across concurrent locales and split chunks', async () => {
  const document = `<!doctype html><!-- %smrt.locale% --><html data-record="%smrt.locale% >" lang="%smrt.locale%" dir='%smrt.direction%'><body><p>%smrt.locale% %smrt.direction%</p><script type="application/json">{"label":"%smrt.locale%","dir":"%smrt.direction%"}</script></body></html>`;
  await Promise.all(
    ['en', 'es', 'ar'].map(async (locale) => {
      const direction = locale === 'ar' ? 'rtl' : 'ltr';
      const expected = document
        .replace('lang="%smrt.locale%"', `lang="${locale}"`)
        .replace("dir='%smrt.direction%'", `dir='${direction}'`);
      for (const chunks of [[document], [...document]]) {
        await handle({
          event: { locals: { i18n: { locale }, direction } } as never,
          resolve: async (_event, options) => {
            let output = '';
            for (let i = 0; i < chunks.length; i++)
              output += await options!.transformPageChunk!({
                html: chunks[i],
                done: i === chunks.length - 1,
              });
            expect(output).toBe(expected);
            return new Response(output);
          },
        });
      }
    }),
  );
});
it('flushes non-document chunks unchanged and bounds an incomplete prefix', async () => {
  for (const chunks of [
    ['<body>%smrt.locale%</body>'],
    ['<!--unfinished %smrt.locale%'],
    [' '.repeat(65537), '<html lang="%smrt.locale%">body</html>'],
  ]) {
    await handle({
      event: { locals: { i18n: { locale: 'es' }, direction: 'ltr' } } as never,
      resolve: async (_event, options) => {
        let output = '';
        for (let i = 0; i < chunks.length; i++)
          output += await options!.transformPageChunk!({
            html: chunks[i],
            done: i === chunks.length - 1,
          });
        expect(output).toBe(chunks.join(''));
        return new Response(output);
      },
    });
  }
});

it('reads request presentation when rendering, after resolve populates locale', async () => {
  const locals: { i18n?: { locale: string }; direction?: string } = {};
  await handle({
    event: { locals } as never,
    resolve: async (_event, options) => {
      locals.i18n = { locale: 'es' };
      locals.direction = 'rtl';
      expect(
        await options!.transformPageChunk!({
          html: '<html lang="%smrt.locale%" dir="%smrt.direction%">',
          done: true,
        }),
      ).toBe('<html lang="es" dir="rtl">');
      return new Response('');
    },
  });
});

it('transforms a small root in a large full SSR chunk without searching body bytes', async () => {
  const body = 'User %smrt.locale% %smrt.direction%'.repeat(4096);
  await handle({
    event: { locals: { i18n: { locale: 'es' }, direction: 'ltr' } } as never,
    resolve: async (_event, options) => {
      expect(
        await options!.transformPageChunk!({
          html: `<html lang=%smrt.locale% dir=%smrt.direction%><body>${body}</body></html>`,
          done: true,
        }),
      ).toBe(`<html lang=es dir=ltr><body>${body}</body></html>`);
      return new Response('');
    },
  });
});
