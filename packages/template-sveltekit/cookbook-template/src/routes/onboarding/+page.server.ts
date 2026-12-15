import { host } from '#lib/server/smrt.js';
import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const data = await event.parent();
  const { searchParams } = event.url;
  const uploadId = searchParams.get('workbook');
  const proposalId = searchParams.get('workbookProposal');
  const workbook = host.workbookImport;
  const accepted = (value: string | null): value is string => !!value && /^[\w-]{1,128}$/.test(value);
  const resume = new URLSearchParams();
  let workbookTemplateId: string | null = null;
  if (workbook) {
    try {
      if (accepted(proposalId)) {
        const saved = await workbook.load({ event, proposalId });
        if (saved) {
          resume.set('proposal', saved.proposalId);
          workbookTemplateId = saved.preview.cookbookId;
        }
      }
      if (accepted(uploadId)) {
        const uploaded = await workbook.loadUpload({ event, uploadId });
        if (uploaded) {
          resume.set('upload', uploaded.uploadId);
          if (resume.has('proposal')) resume.set('refresh', '1');
          workbookTemplateId ??= uploaded.inspection.cookbookId;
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
  )
    redirect(303, returnToWorkbook ?? '/');
  return {
    onboarding: data.onboarding,
    workbookHref: workbook ? returnToWorkbook ?? '/workbook' : null,
    returnToWorkbook,
    workbookTemplateId,
  };
};
