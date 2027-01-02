import { createHash } from 'node:crypto';
import type { LocalApplicationRuntime } from '@happyvertical/smrt-app-runtime';

export interface DesktopConnectionOptions {
  /** The running sidecar and its trusted startup configuration. */
  readonly runtime: LocalApplicationRuntime;
  readonly appId: string;
  readonly sourceRoot: string;
  /** Server-only session credential. Never pass this object to the renderer. */
  readonly sessionToken: string;
  /** Current application data contract revision. */
  readonly contract: string;
}

function handle(...parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
}

/**
 * A sidecar reads this again on admission and resume. The host retains the
 * credential and authorizes each operation separately. A connection is only
 * a stable choice for the shared client, never proof of permission.
 */
export async function readDesktopConnection({
  runtime,
  appId,
  sourceRoot,
  sessionToken,
  contract,
}: DesktopConnectionOptions) {
  if (runtime.resolvedRuntime.profile !== 'local' || !sessionToken) return;
  // Keep app-runtime off the private stdio channel's startup path.
  const { inspectInstallationCustody } = await import(
    '@happyvertical/smrt-app-runtime'
  );
  const { status, installationId } = await inspectInstallationCustody({
    appId,
    sourceRoot,
    dataDirectory: runtime.paths.root,
  });
  if (status !== 'in-custody' || !installationId) return;
  const session = await runtime.restoreSession(sessionToken);
  const principal = session?.user.id;
  const tenant = session?.tenantId;
  const membership = session?.tenantAuthorization?.membershipId;
  if (!session || !principal || !tenant || !membership) return;
  const expiresAt = session.neverExpires
    ? undefined
    : session.expiresAt?.getTime();
  if (!session.neverExpires && (!expiresAt || expiresAt <= Date.now())) return;

  const id = handle('local', appId, installationId, principal, tenant);
  return Object.freeze({
    connection: Object.freeze({
      id,
      target: 'local' as const,
      installation: installationId,
      principal,
      tenant,
    }),
    scope: Object.freeze({
      mode: 'local' as const,
      app: appId,
      server: installationId,
      principal,
      tenant,
      authorization: handle(
        id,
        session.sessionId,
        membership,
        session.permissions.toSorted(),
      ),
      contract,
    }),
    ...(expiresAt !== undefined && { expiresAt }),
  });
}
