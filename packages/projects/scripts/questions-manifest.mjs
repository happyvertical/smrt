/**
 * The questions-only manifest: the subset of this package's built manifest that
 * `@happyvertical/smrt-projects/questions` registers and that a host selecting
 * it migrates. `--write` refreshes the checked-in copy after a build.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const QUESTION_CLASSES = [
  'ProjectQuestion',
  'ProjectDecision',
  'ProjectGovernanceEvent',
  'ProjectWaitingItem',
  'ProjectQuestionEffect',
];
const PACKAGE = '@happyvertical/smrt-projects';

export function questionsManifest(full) {
  const wanted = QUESTION_CLASSES.flatMap((name) => [
    `${PACKAGE}:${name}`,
    `${PACKAGE}:${name}Collection`,
  ]);
  const objects = {};
  for (const key of wanted) {
    const object = full.objects[key];
    if (!object) throw new Error(`${key} is missing from the package manifest`);
    // Generated registration must import the subset entry, never the root.
    objects[key] = { ...object, importPath: `${PACKAGE}/questions` };
  }
  const recipes = (full.recipes ?? []).filter((recipe) =>
    recipe.models.every((model) => objects[model]),
  );
  return {
    version: full.version,
    timestamp: 0,
    packageName: full.packageName,
    packageVersion: full.packageVersion,
    moduleType: full.moduleType,
    objects,
    ...(recipes.length ? { recipes } : {}),
    smrtDependencies: full.smrtDependencies,
    stampsConstructors: full.stampsConstructors,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = (path) => new URL(`../${path}`, import.meta.url);
  const built = JSON.parse(readFileSync(url('dist/manifest.json'), 'utf8'));
  const output = `${JSON.stringify(questionsManifest(built), null, 2)}\n`;
  if (process.argv.includes('--write'))
    writeFileSync(url('src/manifest/questions.manifest.json'), output);
  writeFileSync(url('dist/questions.manifest.json'), output);
}
