// The one place the engine loads a module it cannot name when it is built: a
// module of a SMRT package an app has turned on (#6516). Everything else in
// the engine imports by a literal name, which `entry-graph.test.ts` holds it
// to; this file is that test's single exception, so keep it this small.
//
// What is loaded is never the caller's choice. The host thread read the
// package's manifest, worked out each file from the package's own `exports`
// and handed this worker the list for the recipes its app has on
// (`workerData.recipes`); a URL that is not in that list is refused here.
import { RECIPES } from './recipe-catalog.ts';

/** Import a module of a package recipe by the file URL the catalog holds. */
export async function importPackageModule(
  url: string,
): Promise<Record<string, unknown>> {
  const listed = Object.values(RECIPES).some(
    (recipe) =>
      !!recipe.package &&
      (recipe.modules?.includes(url) || recipe.operationSurface?.[0] === url),
  );
  if (!listed) throw new Error('not a module of a package this app has on');
  return (await import(url)) as Record<string, unknown>;
}
