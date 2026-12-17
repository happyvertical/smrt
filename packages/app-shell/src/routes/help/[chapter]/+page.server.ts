import { error } from '@sveltejs/kit';
import { MAX_HELP_QUESTION } from '#lib/help.js';
import { shellProfile } from '#lib/server/host.js';
import { loadError, ownerOf } from '#lib/server/http.js';
import { localHelpTargetCatalog } from '#lib/server/local-help-provider.js';
import { productManual } from '#lib/server/manual.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  await ownerOf(event).catch((cause) => loadError(cause, event));
  const manual = productManual();
  const chapter = manual?.getChapter(event.params.chapter);
  if (!manual || !chapter) error(404, 'No such Help chapter.');
  const query = (event.url.searchParams.get('q') ?? '')
    .trim()
    .slice(0, MAX_HELP_QUESTION);
  const results = query ? manual.searchLexicalEvidence(query) : [];
  const askHelp = (await shellProfile()) === 'local';
  return {
    chapters: manual.chapters,
    chapter,
    query,
    results: results.map(({ chapterTitle, heading, url }) => ({
      chapterTitle,
      heading,
      url,
    })),
    askHelp,
    selectHelpTarget: askHelp && localHelpTargetCatalog().targets.length > 1,
  };
};
