import { error } from '@sveltejs/kit';
import { shellProfile } from '#lib/server/host.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import { productManual } from '#lib/server/manual.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const manual = productManual();
  const chapter = manual?.getChapter(event.params.chapter);
  if (!manual || !chapter) error(404, 'No such Help chapter.');
  return {
    chapters: manual.chapters,
    chapter,
    askHelp: (await shellProfile()) === 'local',
  };
};
