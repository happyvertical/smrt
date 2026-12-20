import { host } from '#lib/server/smrt.js';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const data = await event.parent();
  const { searchParams } = event.url;
  const uploadId = searchParams.get('workbook') ?? data.onboarding?.proposal?.uploadId;
  const proposalId = searchParams.get('workbookProposal');
  const workbook = host.workbookImport;
  const accepted = (value: string | null | undefined): value is string => !!value && /^[\w-]{1,128}$/.test(value);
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
      if (!(cause instanceof OperationError && [403, 404].includes(cause.status))) throw cause;
    }
  }
  const returnToWorkbook = resume.size ? '/workbook?' + resume : null;
  if (
    data.onboarding?.completed &&
    !data.onboarding.rerunning &&
    searchParams.get('restart') !== '1'
  ) redirect(303, returnToWorkbook ?? '/');
  return {
    onboarding: data.onboarding,
    workbookAvailable: !!workbook,
    uploadId: resume.get('upload'),
    filename,
    expired: !!uploadId && !resume.has('upload'),
    returnToWorkbook,
  };
};
