import { error, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const chapter = host.help?.getChapter(event.params.chapter);
  if (!host.help || !chapter) error(404);
  const query = (event.url.searchParams.get('q') ?? '').trim().slice(0, 300);
  const found = query ? await host.help.search(query) : [];
  return {
    chapters: host.help.chapters,
    chapter,
    query,
    results: found.map(({ chapterTitle, heading, url }) => ({
      label:
        heading === chapterTitle ? heading : `${chapterTitle} · ${heading}`,
      url,
    })),
  };
};
