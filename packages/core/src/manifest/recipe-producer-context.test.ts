import type { RecipeDefinition } from '@happyvertical/smrt-types';
import { describe, expect, it } from 'vitest';
import { buildDomainKnowledgeManifest } from '../knowledge.js';
import type { SmartObjectManifest } from '../scanner/types.js';
import {
  consumedRecipes,
  localKnowledgeRecipes,
  mergeManifestRecipes,
  readLocalRecipeManifest,
  registerRecipeProducer,
  setConsumedRecipes,
  stableKnowledgeTimestamp,
} from './recipe-producer-context.js';

const recipe = (id: string, label = id): RecipeDefinition => ({
  id,
  className: 'FixtureRecipe',
  label,
  summary: label,
  synonyms: [],
  models: [],
  nav: [],
  requires: [],
});

const manifest = (): SmartObjectManifest => ({
  version: '1.0.0',
  timestamp: 0,
  packageName: '@fixture/local',
  objects: {},
});
const knowledge = () =>
  buildDomainKnowledgeManifest({
    manifest: manifest(),
    rootDir: import.meta.dirname,
  });

describe('private manifest recipe coordination', () => {
  it('preserves declared order, deduplicates identical records and rejects same-id different declarations', () => {
    const a = recipe('z.local');
    const b = recipe('a.external');
    expect(mergeManifestRecipes([a], [b, a])).toEqual([a, b]);
    expect(() =>
      mergeManifestRecipes([a], [recipe(a.id, 'Different owner declaration')]),
    ).toThrow('Conflicting recipe z.local');
  });
  it('isolates plugin identity and refreshes dependency state without waiting on the consumer', async () => {
    const a = {};
    const b = {};
    let local: SmartObjectManifest = {
      ...manifest(),
      recipes: [recipe('local')],
    };
    registerRecipeProducer(a, async () => local);
    registerRecipeProducer(b, async () => null);
    setConsumedRecipes(a, [recipe('dependency')]);
    expect(consumedRecipes(b)).toEqual([]);
    expect((await readLocalRecipeManifest(a))?.recipes).toEqual(local.recipes);
    local = manifest();
    setConsumedRecipes(a, []);
    expect((await readLocalRecipeManifest(a))?.recipes).toBeUndefined();
    expect(consumedRecipes(a)).toEqual([]);
  });
  it('distinguishes absent local authority from authoritative removal and retains actual manifest provenance', () => {
    const previous = {
      packageName: '@fixture/local',
      recipes: [recipe('local')],
    };
    const artifact = {
      ...knowledge(),
      packageName: '@fixture/local',
      recipes: [recipe('dependency')],
      sourceHashes: { manifest: 'actual-runtime-hash' },
    };
    expect(localKnowledgeRecipes(artifact, null, previous).recipes).toEqual(
      previous.recipes,
    );
    expect(localKnowledgeRecipes(artifact, null).recipes).toBeUndefined();
    const cleared = localKnowledgeRecipes(artifact, manifest(), previous);
    expect(cleared.recipes).toBeUndefined();
    expect(cleared.sourceHashes.manifest).toBe('actual-runtime-hash');
  });
  it('preserves only unchanged artifact timestamps and never hides changed recipe metadata', () => {
    const before = {
      ...knowledge(),
      generatedAt: 'before',
      packageName: '@fixture/local',
      recipes: [recipe('local')],
    };
    expect(
      stableKnowledgeTimestamp({ ...before, generatedAt: 'after' }, before)
        .generatedAt,
    ).toBe('before');
    expect(
      stableKnowledgeTimestamp(
        {
          ...before,
          generatedAt: 'after',
          recipes: [recipe('local', 'Changed')],
        },
        before,
      ).generatedAt,
    ).toBe('after');
  });
});
