import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import {
  apiKeyServices,
  createInferenceSettingsPage,
} from '@happyvertical/smrt-template-sveltekit/host/settings';
import { NATIVE_WORKBOOK_MAX_BYTES } from '@happyvertical/smrt-template-sveltekit/host/workbook';
import type { Actions, RequestEvent } from '@sveltejs/kit';
import { error, redirect } from '@sveltejs/kit';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

const inferenceSettings = createInferenceSettingsPage(host.inferenceSettings);

export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const data = await event.parent();
  const { searchParams } = event.url;
  const uploadId =
    searchParams.get('workbook') ?? data.onboarding?.proposal?.uploadId;
  const proposalId = searchParams.get('workbookProposal');
  const workbook = host.workbookImport;
  const accepted = (value: string | null | undefined): value is string =>
    !!value && /^[\w-]{1,128}$/.test(value);
  const resume = new URLSearchParams();
  let filename: string | null = null;
  if (workbook) {
    try {
      if (accepted(proposalId)) {
        const saved = await workbook.load({ event, proposalId });
        if (saved) resume.set('proposal', saved.proposalId);
      }
      if (accepted(uploadId)) {
        const uploaded = await workbook.loadUpload({ event, uploadId });
        if (uploaded) {
          resume.set('upload', uploaded.uploadId);
          filename = uploaded.filename;
          if (resume.has('proposal')) resume.set('refresh', '1');
        }
      }
    } catch (cause) {
      if (
        !(cause instanceof OperationError && [403, 404].includes(cause.status))
      )
        throw cause;
    }
  }
  const returnToWorkbook = resume.size ? '/workbook?' + resume : null;
  if (
    data.onboarding?.completed &&
    !data.onboarding.rerunning &&
    searchParams.get('restart') !== '1'
  )
    redirect(303, returnToWorkbook ?? '/');
  if (workbook && data.onboarding && !event.locals.i18n)
    await nativeLanguageSnapshot(event);
  const inference =
    workbook && data.onboarding ? await inferenceSettings.load(event) : null;
  return {
    inference: inference ? apiKeyServices(inference) : null,
    onboarding: data.onboarding,
    workbookAvailable: !!workbook,
    maxWorkbookBytes: NATIVE_WORKBOOK_MAX_BYTES,
    uploadId: resume.get('upload'),
    filename,
    expired: !!uploadId && !resume.has('upload'),
    returnToWorkbook,
  };
};

// Reuse the settings action authorization and secret handling. The wizard's
// same-page form only mounts the inference controls exercised during setup.
export const actions: Actions = Object.fromEntries(
  [
    'connectKey',
    'listModels',
    'testCandidate',
    'discoverModels',
    'testConnection',
  ].map((name) => [
    name,
    async (event: RequestEvent) => {
      if (!host.workbookImport) error(404, 'Unavailable');
      const progress = await host.onboarding({
        ...event,
        request: new Request(event.url),
      });
      if (!progress.ok) error(403, 'Owner session required');
      if ((await progress.json()).step !== 'ai')
        error(409, 'AI setup is not active');
      if (!event.locals.i18n) await nativeLanguageSnapshot(event);
      return inferenceSettings.actions[name](event);
    },
  ]),
);
