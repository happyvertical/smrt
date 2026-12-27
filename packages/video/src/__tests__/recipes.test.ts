import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exposedCrudVerbs } from '@happyvertical/smrt-core';
import { ManifestGenerator } from '@happyvertical/smrt-core/manifest';
import { ManifestAdapter, OxcScanner } from '@happyvertical/smrt-scanner';
import type { RecipeDefinition } from '@happyvertical/smrt-types';
import { beforeAll, describe, expect, it } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import {
  Character,
  Scene,
  VideoComposition,
  VideoLibraryRecipe,
  VideoSequence,
  VideoShot,
} from '../index.js';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PACKAGE = '@happyvertical/smrt-video';

describe('video recipes (#4409)', () => {
  it('declares Video over the planning models, fully editable', () => {
    expect(VideoLibraryRecipe.id).toBe('video.library');
    expect(VideoLibraryRecipe.label).toBe('Video');
    expect(VideoLibraryRecipe.models).toEqual([
      VideoComposition,
      VideoSequence,
      VideoShot,
      Character,
      Scene,
    ]);
    expect(VideoLibraryRecipe.exposure).toBeUndefined();
    expect(VideoLibraryRecipe.section.id).toBe('publish');
    expect(VideoLibraryRecipe.nav.map((entry) => entry.label)).toEqual([
      'Videos',
      'Sequences',
      'Shots',
      'Characters',
      'Scenes',
    ]);
  });

  describe('scanned and emitted', () => {
    let recipes: RecipeDefinition[];
    let errors: string[];
    let exposedModels: Set<string>;

    beforeAll(async () => {
      const scanner = new OxcScanner({
        cwd: packageRoot,
        include: ['src/**/*.ts'],
        exclude: ['**/*.test.ts', '**/__tests__/**', '**/*.d.ts'],
      });
      const { results, resolved } = await scanner.scanAndResolve();
      errors = results.errors
        .filter((diagnostic) => diagnostic.severity === 'error')
        .map((diagnostic) => `${diagnostic.filePath}: ${diagnostic.message}`);
      const manifest = new ManifestAdapter().toManifest(resolved, {
        packageName: PACKAGE,
        typeAliases: results.typeAliases,
        recipes: results.recipes,
      });
      // The build derives this from the dependency tree; it lets the generator
      // merge the Content fields the three STI models inherit, the same way the
      // shipped manifest.json carries them, so `options` can curate them. It
      // also names smrt-assets so the five Asset subclasses resolve to the
      // `assets` table instead of each getting a table of its own (one of
      // which, `character_assets`, is CharacterOwnedAsset's table).
      manifest.smrtDependencies = [
        '@happyvertical/smrt-assets',
        '@happyvertical/smrt-content',
        '@happyvertical/smrt-core',
      ];
      new ManifestGenerator().applyGenerationPasses(manifest, {
        packageName: PACKAGE,
        packageJson: JSON.parse(
          readFileSync(resolve(packageRoot, 'package.json'), 'utf-8'),
        ),
      });
      recipes = manifest.recipes ?? [];
      exposedModels = new Set(
        Object.entries(manifest.objects)
          .filter(([, object]) =>
            exposedCrudVerbs(object.decoratorConfig?.api).includes('list'),
          )
          .map(([name]) => name.split(':').pop() ?? name),
      );
    });

    it('passes scanner validation and the merged-manifest field checks', () => {
      expect(errors).toEqual([]);
    });

    it('emits the recipe with its label and plain-words help', () => {
      const recipe = recipes.find((entry) => entry.id === 'video.library');
      expect(recipe?.label).toBe('Video');
      expect(recipe?.exposure).toBeUndefined();
      expect(recipe?.help?.markdown).toContain('## Tasks');
      expect(recipe?.help?.fieldRefs?.length).toBeGreaterThan(0);
      expect(recipe?.help?.fieldRefs).toContain('VideoShot.scriptText');
    });

    it('publishes independent title and relationship caption keys with exact stock defaults', () => {
      const recipe = recipes.find((entry) => entry.id === 'video.library');
      if (!recipe) throw new Error('Published Video recipe is missing');
      const sequence = recipe.options?.[`${PACKAGE}:VideoSequence`]?.fields;
      const shot = recipe.options?.[`${PACKAGE}:VideoShot`]?.fields;
      const roles = [
        [recipe, 'video.recipes.library.label', 'Video', 'Vídeo'],
        [
          sequence?.compositionId,
          'video.recipes.library.options.VideoSequence.fields.compositionId.label',
          'Video',
          'Vídeo',
        ],
        [
          shot?.sequenceId,
          'video.recipes.library.options.VideoShot.fields.sequenceId.label',
          'Sequence',
          'Secuencia',
        ],
        [
          shot?.sceneId,
          'video.recipes.library.options.VideoShot.fields.sceneId.label',
          'Scene',
          'Escena',
        ],
      ] as const;
      for (const [site, key, en, es] of roles) {
        expect(site?.label).toBe(en);
        expect(site?.labelKey).toBe(key);
        expect(
          messageCatalog.messages
            .filter((message) => message.key === key)
            .map(({ locale, template }) => [locale, template]),
        ).toEqual([
          ['en', en],
          ['es', es],
        ]);
      }

      expect(
        recipe.nav
          .filter((entry) =>
            ['video', 'sequence', 'scene'].includes(entry.noun ?? ''),
          )
          .map(({ noun, nounKey }) => [noun, nounKey]),
      ).toEqual([
        ['video', 'video.recipe.video'],
        ['sequence', 'video.recipe.sequence'],
        ['scene', 'video.recipe.scene'],
      ]);
    });

    it('lists every nav model on the generated surface', () => {
      const recipe = recipes.find((entry) => entry.id === 'video.library');
      if (!recipe) throw new Error('Published Video recipe is missing');
      const models = recipe.nav.map((entry) => entry.model.split(':').pop());
      expect(models).toEqual(
        VideoLibraryRecipe.nav.map(({ model }) => model.name),
      );
      for (const model of models) {
        expect(exposedModels.has(model ?? ''), model).toBe(true);
      }
    });
  });
});
