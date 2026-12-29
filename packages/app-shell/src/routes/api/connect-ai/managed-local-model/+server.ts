import { createHash } from 'node:crypto';
import {
  desktopManagedLocalModel,
  mountManagedLocalModelRoutes,
} from '@happyvertical/smrt-desktop/managed-local-model';
import { CUSTOMIZE_INFERENCE_PERMISSION } from '@happyvertical/smrt-inference/server';
import {
  asSettingsOwner,
  assistantSettings,
} from '#lib/server/agent-cli/service.js';
import { shellProfile } from '#lib/server/host.js';
import { guarded, ownerOf } from '#lib/server/http.js';
import { writeInferenceSettings } from '#lib/server/inference-settings-gate.js';
import {
  managedLocalChoice,
  privilegedDesktopOrigin,
  sameManagedLocalChoice,
} from '#lib/server/managed-local-model.js';
import { PolicyError, principalFromLocals } from '#lib/server/owner.js';
import { runtime } from '#lib/server/smrt.js';
import type { RequestEvent, RequestHandler } from './$types';

async function authorize(event: RequestEvent) {
  const owner = await ownerOf(event).catch(() => null);
  if (!owner || event.request.signal.aborted) return null;
  if (
    (await shellProfile()) !== 'local' ||
    event.request.headers.has('authorization')
  )
    return null;
  const token = event.cookies.get(runtime.sessionCookie.name);
  const live = token
    ? await (await runtime.localRuntime()).restoreSession(token)
    : null;
  if (
    !live ||
    live.sessionId !== event.locals.sessionId ||
    live.user.id !== owner.id ||
    live.tenantId !== owner.tenantId ||
    live.parent ||
    live.permissionCeiling !== null ||
    !['local-bootstrap', 'password', 'passkey'].includes(
      live.authMethod ?? '',
    ) ||
    !(await runtime.hasApplicationPermission(
      live.sessionId,
      CUSTOMIZE_INFERENCE_PERMISSION,
    ))
  )
    return null;

  if (event.request.signal.aborted) return null;
  return {
    owner,
    sessionIdHash: createHash('sha256').update(live.sessionId).digest('hex'),
    canManage: privilegedDesktopOrigin() === event.url.origin,
  };
}

const routes = mountManagedLocalModelRoutes<RequestEvent>({
  control: desktopManagedLocalModel,
  async authorize(event) {
    const authorized = await authorize(event);
    if (!authorized) return null;
    const { owner, sessionIdHash, canManage } = authorized;
    return {
      ownerId: owner.id,
      tenantId: owner.tenantId,
      sessionId: sessionIdHash,
      canManage,
      async selected(targetId, revision) {
        return sameManagedLocalChoice(
          await managedLocalChoice(owner),
          targetId,
          revision,
        );
      },
      select: (targetId, revision) =>
        writeInferenceSettings(async () => {
          const current = await authorize(event);
          if (
            !current?.canManage ||
            current.sessionIdHash !== sessionIdHash ||
            current.owner.id !== owner.id ||
            current.owner.tenantId !== owner.tenantId
          )
            return false;
          const provider = await desktopManagedLocalModel()?.selected(
            targetId,
            revision,
          );
          if (provider?.target.id !== targetId) return false;
          const final = await authorize(event);
          if (
            !final?.canManage ||
            final.sessionIdHash !== sessionIdHash ||
            final.owner.id !== owner.id ||
            final.owner.tenantId !== owner.tenantId
          )
            return false;
          await asSettingsOwner(owner, () =>
            assistantSettings().write({
              engine: 'api',
              managedLocal: { targetId, revision },
            }),
          );
          return true;
        }),
    };
  },
});

// The mount collapses every refusal to 403 not_allowed; nobody signed in is a
// 401, as for every other builder route.
const signedIn =
  (handler: (event: RequestEvent) => Promise<Response>) =>
  (event: RequestEvent) => {
    if (!principalFromLocals(event.locals))
      throw new PolicyError(401, 'sign in first', 'sign_in');
    return handler(event);
  };

export const GET: RequestHandler = guarded(signedIn(routes.GET));
export const POST: RequestHandler = guarded(signedIn(routes.POST));
