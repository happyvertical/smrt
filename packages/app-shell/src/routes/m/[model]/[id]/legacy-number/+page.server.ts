import { error, fail, redirect } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import {
  assertNativeRecordId,
  ident,
  loadError,
  type NativePresentationEvent,
  nativeText,
  ownerOf,
} from '#lib/server/http.js';
import { authorCaller } from '#lib/server/owner.js';
import { DEPENDS } from '#lib/ui/events.js';
import { EngineError } from '../../../../../engine/errors.ts';
import type { Actions, PageServerLoad } from './$types';

const MAX_FORM_SIZE = 1024;

async function unavailable(event: NativePresentationEvent): Promise<never> {
  error(
    404,
    await nativeText(event, 'app_shell.transaction_print.unavailable'),
  );
}

function recordHref(model: string, id: string, url: URL): string {
  const language = url.searchParams.get('lang');
  const search = new URLSearchParams(language ? { lang: language } : {});
  return `/m/${encodeURIComponent(model)}/${encodeURIComponent(id)}${search.size ? `?${search}` : ''}`;
}

async function target(
  event: NativePresentationEvent & { params: { model: string; id: string } },
) {
  const { params } = event;
  await assertNativeRecordId(params.id, event);
  try {
    return { model: ident(params.model, 'model'), id: params.id };
  } catch {
    return unavailable(event);
  }
}

async function reviewedRevisions(request: Request) {
  if (
    !/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(
      request.headers.get('content-type') ?? '',
    )
  )
    return;
  const text = await request.text();
  if (text.length > MAX_FORM_SIZE) return;
  const fields = new URLSearchParams(text);
  const settings = fields.get('expectedSettingsRevision');
  const source = fields.get('expectedSourceRevision');
  if (
    fields.size !== 2 ||
    settings === null ||
    !/^[1-9]\d{0,15}$/.test(settings) ||
    source === null ||
    !/^[a-f0-9]{64}$/.test(source)
  )
    return;
  const expectedSettingsRevision = Number(settings);
  if (!Number.isSafeInteger(expectedSettingsRevision)) return;
  return { expectedSettingsRevision, expectedSourceRevision: source };
}

export const load: PageServerLoad = async (event) => {
  event.setHeaders({ 'cache-control': 'private, no-store' });
  const owner = await ownerOf(event).catch((cause) => loadError(cause, event));
  const { model, id } = await target(event);
  event.depends(DEPENDS.records);
  const host = await hostFor('live');
  const review = await host.previewOfficialDocumentNumber(
    authorCaller(owner, host),
    model,
    id,
  );
  if (!review) return unavailable(event);
  return { review, backHref: recordHref(model, id, event.url) };
};

export const actions = {
  default: async (event) => {
    const owner = await ownerOf(event).catch((cause) =>
      loadError(cause, event),
    );
    const { model, id } = await target(event);
    const revisions = await reviewedRevisions(event.request);
    if (!revisions) return fail(400, { problem: 'invalid' as const });
    const host = await hostFor('live');
    const principal = authorCaller(owner, host);
    const review = await host.previewOfficialDocumentNumber(
      principal,
      model,
      id,
    );
    if (!review) return unavailable(event);
    if (
      !review.preview.ok ||
      review.settingsRevision !== revisions.expectedSettingsRevision ||
      review.sourceRevision !== revisions.expectedSourceRevision
    )
      return fail(409, { problem: 'changed' as const });
    try {
      await host.adoptOfficialDocumentNumber(principal, model, id, revisions);
    } catch (cause) {
      if (cause instanceof EngineError) {
        if (cause.code === 'not_found') return unavailable(event);
        if (cause.code === 'refused' || cause.code === 'stale_fence')
          return fail(409, { problem: 'changed' as const });
      }
      throw cause;
    }
    redirect(303, recordHref(model, id, event.url));
  },
} satisfies Actions;
