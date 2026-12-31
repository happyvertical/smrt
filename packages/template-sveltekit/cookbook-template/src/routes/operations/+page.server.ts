import { approvedOperationForms } from '@happyvertical/smrt-svelte/operations/forms';
import { error } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import {
  nativeOperationForms,
  nativeReportRun,
} from '../../lib/server/native-recipes.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, fetch }) => {
  if (!host.recipeSurfaces) error(404);
  const definitions = await host.recipeSurfaces.definitions(locals);
  return {
    canReview: (await fetch('/api/recipes/approval')).ok,
    workbook: !!host.workbookImport,
    commands: approvedOperationForms(definitions, nativeOperationForms)
      // A form filled in from a stored record is opened from that record.
      .filter(({ form }) => !(form.record && form.list))
      .map(({ form }) => ({
        title: form.title,
        consequence: form.consequence,
        href: `/operations/${encodeURIComponent(form.recipeId)}/${encodeURIComponent(form.operation)}`,
      })),
    reports: definitions.some(
      ({ recipeId, operations }) =>
        recipeId === nativeReportRun?.recipeId &&
        operations.some(({ name }) => name === nativeReportRun?.operation.name),
    ),
  };
};
