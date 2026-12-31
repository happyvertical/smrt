import { loadError, ownerOf } from '#lib/server/http.js';
import { ApiError, api } from '#lib/ui/api.js';
import type { ImportState } from '#lib/ui/import.js';
import { needOwner } from '#lib/ui/load.js';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const { parent, fetch } = event;
  needOwner((await parent()).description);
  // Whether the app's packages offer anything a workbook can fill.
  const packages = await api<{ offered: boolean }>(
    '/api/shell/import/packages',
    { fetch },
  ).then(
    ({ data }) => data?.offered === true,
    () => false,
  );
  try {
    const { data } = await api<{ import: ImportState | null }>(
      '/api/shell/import',
      { fetch },
    );
    return { current: data?.import, packages };
  } catch (cause) {
    if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500)
      throw cause;
    // A failed status read cannot establish that there is no saved import.
    return { current: undefined, packages };
  }
};
