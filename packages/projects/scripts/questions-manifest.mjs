/**
 * The questions-only manifest: the subset of this package's built manifest that
 * `@happyvertical/smrt-projects/questions` registers and that a host selecting
 * it migrates. `--write` refreshes the checked-in shape after a build.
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

// The subset has its own registration boundary. Root-only model dependencies
// must not become part of the Questions manifest when the package grows.
const QUESTION_SMRT_DEPENDENCIES = new Set([
  '@happyvertical/smrt-core',
  '@happyvertical/smrt-prompts',
  '@happyvertical/smrt-subscriptions',
  '@happyvertical/smrt-tenancy',
  '@happyvertical/smrt-timesheets',
]);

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
    moduleType: full.moduleType,
    objects,
    ...(recipes.length ? { recipes } : {}),
    smrtDependencies: full.smrtDependencies?.filter((dependency) =>
      QUESTION_SMRT_DEPENDENCIES.has(dependency),
    ),
    stampsConstructors: full.stampsConstructors,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = (path) => new URL(`../${path}`, import.meta.url);
  const built = JSON.parse(readFileSync(url('dist/manifest.json'), 'utf8'));
  const shape = questionsManifest(built);
  const write = (path, manifest) =>
    writeFileSync(url(path), `${JSON.stringify(manifest, null, 2)}\n`);
  if (process.argv.includes('--write'))
    write('src/manifest/questions.manifest.json', shape);
  write('dist/questions.manifest.json', {
    ...shape,
    packageVersion: built.packageVersion,
  });
}
