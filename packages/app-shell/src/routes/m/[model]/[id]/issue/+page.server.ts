import { randomUUID } from 'node:crypto';
import { error, fail, type RequestEvent, redirect } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import {
  assertNativeRecordId,
  ident,
  loadError,
  nativeText,
  ownerOf,
  principalOfCaller,
} from '#lib/server/http.js';
import type { Principal } from '#lib/server/owner.js';
import { modelHref } from '#lib/ui/menu.js';
import type { Actions, PageServerLoad } from './$types';

async function issueTarget(
  event: RequestEvent<{ model: string; id: string }>,
  owner: Principal,
) {
  const model = ident(event.params.model, 'model');
  const id = event.params.id;
  await assertNativeRecordId(id, event);
  const host = await hostFor('live');
  const principal = await principalOfCaller(
    { kind: 'owner', principal: owner },
    host.def,
  );
  return {
    host,
    principal,
    model,
    id,
    backHref: `${modelHref(model)}/${encodeURIComponent(id)}`,
  };
}

export const load: PageServerLoad = async (event) => {
  const owner = await ownerOf(event).catch((cause) => loadError(cause, event));
  const { host, principal, model, id, backHref } = await issueTarget(
    event,
    owner,
  );
  const target = await host.prepareDocumentIssue(principal, model, id);
  if (!target)
    error(
      404,
      await nativeText(event, 'app_shell.transaction_issue.unavailable'),
    );
  if (target.issued) redirect(303, backHref);
  return {
    ...target,
    attempt: randomUUID(),
    backHref,
    modelLabel: host.def.models[model]?.label ?? model,
  };
};

export const actions: Actions = {
  default: async (event) => {
    const owner = await ownerOf(event).catch((cause) =>
      loadError(cause, event),
    );
    const { host, principal, model, id, backHref } = await issueTarget(
      event,
      owner,
    );
    const form = await event.request.formData();
    const attempt = form.get('attempt');
    const draftRevision = form.get('draftRevision');
    const settingsRevision = form.get('settingsRevision');
    const officialNumber = form.get('officialNumber');
    if (
      typeof attempt !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(attempt) ||
      typeof draftRevision !== 'string' ||
      !/^[0-9a-f]{64}$/.test(draftRevision) ||
      typeof settingsRevision !== 'string' ||
      !/^\d{1,16}$/.test(settingsRevision) ||
      !Number.isSafeInteger(Number(settingsRevision)) ||
      (officialNumber !== null &&
        (typeof officialNumber !== 'string' || officialNumber.length > 64))
    )
      return fail(400, {
        message: await nativeText(event, 'app_shell.transaction_issue.invalid'),
      });
    try {
      await host.issueDocument(principal, model, id, {
        attemptId: attempt,
        expectedDraftRevision: draftRevision,
        expectedSettingsRevision: Number(settingsRevision),
        ...(officialNumber?.trim()
          ? { officialNumber: officialNumber.trim() }
          : {}),
      });
    } catch {
      return fail(409, {
        message: await nativeText(event, 'app_shell.transaction_issue.retry'),
      });
    }
    redirect(303, backHref);
  },
};
