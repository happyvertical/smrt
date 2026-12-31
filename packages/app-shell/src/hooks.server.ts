/**
 * Request foundation from `@happyvertical/smrt-app-runtime/sveltekit`: the
 * fail-closed startup gate (`init`) and the signed session that supplies the
 * owner's identity and tenant context. Configure the runtime in
 * `#lib/server/smrt`. The builder operations' generated REST routes are served
 * by `appsRestHandle` (approval gate, logged errors) after the session is set.
 */

import { sequence } from '@sveltejs/kit/hooks';
import { appsRestHandle } from '#lib/server/apps-rest.js';
import { localPlace, startBackups, stopBackups } from '#lib/server/backup.js';
import { settlePendingRestore } from '#lib/server/backup-restore.js';
import { installChangeReview } from '#lib/server/change-review.js';
import {
  registerDocumentJobs,
  releaseDocuments,
  startDocuments,
  stopDocuments,
} from '#lib/server/documents.js';
import { registerEmbeddedDrain } from '#lib/server/embed-slot.js';
import { installErrorReporting } from '#lib/server/error-reporting.js';
import { closeAllStreams } from '#lib/server/events.js';
import { drainShell, shellProfile } from '#lib/server/host.js';
import { installHostedInferenceGate } from '#lib/server/hosted-inference.js';
import {
  installHostedProvisioning,
  settleHostedProvisioning,
  stopHostedProvisioning,
} from '#lib/server/hosted-provisioning.js';
import { shellImports, stopShellImports } from '#lib/server/import-runtime.js';
import { installMethodCodeGate } from '#lib/server/method-code.js';
import {
  drainMethodRunner,
  installMethodRunner,
} from '#lib/server/method-runner.js';
import {
  migrateOnlyRequested,
  runMigrateSchemaCommand,
} from '#lib/server/migrate-schema.js';
import { runOperatorCommand } from '#lib/server/operator.js';
import {
  ensureOwnerHandoff,
  keepOwnerHandoffFresh,
} from '#lib/server/owner-handoff.js';
import { servePhones, stopPhoneAccess } from '#lib/server/phone-access.js';
import {
  refusePhoneSessionCookie,
  withPhoneSession,
} from '#lib/server/phone-sessions.js';
import { installRequestCapGate } from '#lib/server/request-cap.js';
import { createDrain } from '#lib/server/shutdown.js';
import { runtime } from '#lib/server/smrt.js';
import { storageMeteringHandle } from '#lib/server/storage-metering-handle.js';
import { building, dev } from '$app/env';
import { documentLocale } from './i18n/document.js';

export const init = async () => {
  // `smrt-app-shell migrate-schema` (#5767, `build/migrate.js`): the one place
  // the startup gate is not run, because the gate refuses the unmigrated
  // database this command migrates. The flag is a process-private symbol only
  // that entry sets; it never listens, and nothing else is started here.
  if (migrateOnlyRequested()) {
    registerEmbeddedDrain(
      createDrain({ drain: async () => ({ closed: 0, busy: 0 }) }),
      {
        run: (argv) =>
          runMigrateSchemaCommand(argv, {
            out: (line) => process.stdout.write(`${line}\n`),
            err: (line) => process.stderr.write(`${line}\n`),
          }),
      },
    );
    return;
  }
  // `GLITCHTIP_DSN` set: server error reporting starts with no app code
  // (#5912). Unset: nothing runs and the SDK is never imported. Before the
  // gate, so a startup failure is reported too.
  if (!building) await installErrorReporting();
  // A restore the owner prepared, or a swap that was cut off, is settled while
  // nothing is open yet (#6445). It never rejects: the app opens either way.
  // Not in an operator command, which runs beside the app.
  if (
    !building &&
    process.env.SMRT_APP_SHELL_OPERATOR !== '1' &&
    (await shellProfile()) === 'local'
  )
    await settlePendingRestore(localPlace(runtime), {
      warn: (line) => process.stderr.write(`${line}\n`),
    });
  await runtime.ready();
  // The ordered drain (end streams, wait for imports, close every open app),
  // handed to whoever owns the listener through the build's entries: `./start`
  // wires it to SIGTERM/SIGINT and exits (#5494); `./embed` returns it to a
  // host that owns its own listener, signals and exit (#5546). This file
  // installs no signal handler. Not under `vite dev` (vite owns its signals)
  // or the build's analysis pass.
  if (!dev && !building)
    registerEmbeddedDrain(
      createDrain({
        drain: drainShell,
        endStreams: closeAllStreams,
        stopWork: async () => {
          stopHostedProvisioning();
          // The document being read finishes; no new one starts (#6711).
          const documents = stopDocuments();
          await Promise.all([
            settleHostedProvisioning(),
            // smrt-jobs lets the imports' handler go only once every runner
            // has stopped, so a refusal is tried again after the documents'.
            stopShellImports().catch(async () => {
              await documents;
              await stopShellImports();
            }),
            // Method runs in flight finish (at most 5 s); no new one starts.
            drainMethodRunner(),
            // Phones have their own listener in this process (#6447).
            stopPhoneAccess(),
            // A backup in progress finishes; what is due waits (#6445).
            stopBackups(),
            documents,
          ]);
          releaseDocuments();
        },
      }),
      // One-shot operator commands (`smrt-app-shell migrate-to-postgres`,
      // #5193), run by `build/operator.js` inside this bundle.
      {
        run: (argv) =>
          runOperatorCommand(argv, {
            out: (line) => process.stdout.write(`${line}\n`),
            err: (line) => process.stderr.write(`${line}\n`),
          }),
      },
      // Desktop only: starts phone access again if the owner left it on (#6447).
      servePhones,
      {
        getVerifiedSessionId: runtime.getVerifiedSessionId,
        // The embedding host opts in after the cloud shell has initialized.
        async configureRemoteMcp(options) {
          const { configureRemoteMcp } = await import(
            '#lib/server/remote-mcp.js'
          );
          await configureRemoteMcp(options);
        },
        async cleanupExpiredRemoteWorkbookSource({ tenantId, userId, appId }) {
          if ((await shellProfile()) !== 'cloud') {
            throw new Error(
              'Remote workbook cleanup is available only in the cloud profile.',
            );
          }
          const { cleanupExpiredCloudWorkbookSource } = await import(
            '#lib/server/cloud-import.js'
          );
          return cleanupExpiredCloudWorkbookSource(
            { id: userId, tenantId },
            { appId },
          );
        },
      },
    );
  // The assistant's review of the changes waiting runs after the exact checks.
  installChangeReview();
  // Hosted: the hosted inference gate is registered, or the server does not
  // start (#5194). The desktop never registers one.
  await installHostedInferenceGate({
    db: async () => (await runtime.deployedRuntime()).db,
  });
  // Plan changes provision or revoke the members' hosted keys, where the
  // operator configured a gateway (#5194). Inert otherwise and on the desktop.
  await installHostedProvisioning({
    db: async () => (await runtime.deployedRuntime()).db,
  });
  // Hosted: app-authored method code runs only for a tenant whose plan grants
  // it (#5194); the check is built here or the server does not start.
  await installMethodCodeGate({
    db: async () => (await runtime.deployedRuntime()).db,
  });
  // Hosted: method code never runs in this process. No runner configured
  // means every run is refused (logged once); a runner setting this build
  // cannot honour stops the server (#5597).
  await installMethodRunner();
  // Hosted: the plan's request cap per billing period (#5198), read from the
  // plan's `api.requests` threshold. Inert on the desktop.
  await installRequestCapGate({
    db: async () => (await runtime.deployedRuntime()).db,
  });
  // The hosted app has no owner link to hand off and no embedded job runner
  // for workbook imports (both are the desktop's): neither starts there.
  if ((await shellProfile()) === 'cloud') return;
  // First start: leave the one-time owner link for `smrt app open` (#5165).
  // Also renew a link an earlier boot or `smrt app setup` saved, while no owner has claimed it.
  await ensureOwnerHandoff(runtime);
  keepOwnerHandoffFresh(runtime);
  // Backups run by themselves from here on (#6445). Nothing waits for them.
  if (!building) void startBackups(runtime);
  // Document intake (#6711), where the product turned it on. Its job handler
  // is registered before any job runner of this process starts: smrt-jobs
  // closes registration then.
  if (!building) await registerDocumentJobs();
  await shellImports().catch(() => {
    process.stderr.write(
      'Workbook imports are unavailable. Opening Import will try again.\n',
    );
  });
  if (!building)
    await startDocuments().catch(() => {
      process.stderr.write(
        'Documents are not being read yet. The next start will try again.\n',
      );
    });
};
export const handle = sequence(
  withPhoneSession(runtime.handle, () => runtime.sessionCookie.name),
  refusePhoneSessionCookie,
  storageMeteringHandle,
  appsRestHandle,
  async ({ event, resolve }) =>
    resolve(event, {
      transformPageChunk: documentLocale(() => ({
        locale: event.locals.i18n?.locale ?? 'en',
        direction: event.locals.direction ?? 'ltr',
      })),
    }),
);
