import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createProjectQuestionBadgeSource,
  PROJECT_QUESTION_BADGE_COUNTS,
} from '../svelte/questions/badges.js';
import * as screens from '../svelte/questions/index.js';
import type { ProjectQuestionsClient } from '../svelte/questions/types.js';

const manifest = (file: string) =>
  JSON.parse(
    readFileSync(new URL(`../manifest/${file}`, import.meta.url), 'utf8'),
  );

describe('the projects.questions recipe', () => {
  const recipe = manifest('questions.manifest.json').recipes.find(
    (entry: { id: string }) => entry.id === 'projects.questions',
  );

  it('is in the questions-only manifest with both entries', () => {
    expect(recipe.nav.map((entry: { label: string }) => entry.label)).toEqual([
      'Questions',
      'Waiting',
    ]);
  });

  it('uses the host client for nav counts and publishes refreshes', async () => {
    const counts = createProjectQuestionBadgeSource(
      () =>
        ({
          count: async () => ({ questions: 3, waiting: 1 }),
        }) as ProjectQuestionsClient,
    );
    let refreshes = 0;
    const unsubscribe = counts.subscribe(() => {
      refreshes++;
    });
    await expect(
      counts.load(Object.values(PROJECT_QUESTION_BADGE_COUNTS)),
    ).resolves.toEqual({
      [PROJECT_QUESTION_BADGE_COUNTS.questions]: 3,
      [PROJECT_QUESTION_BADGE_COUNTS.waiting]: 1,
    });
    await expect(counts.load(['unrelated'])).resolves.toEqual({});
    counts.refresh();
    unsubscribe();
    counts.refresh();
    expect(refreshes).toBe(1);
  });

  it('names only components its screens entry exports', () => {
    expect(recipe.surfaces.length).toBe(3);
    for (const surface of recipe.surfaces) {
      const [specifier, name] = surface.export.split('#');
      expect(specifier).toBe('@happyvertical/smrt-projects/svelte/questions');
      expect(screens).toHaveProperty(name);
    }
    expect(
      recipe.surfaces
        .filter((surface: { kind: string }) => surface.kind === 'route')
        .map((surface: { path: string }) => surface.path),
    ).toEqual([
      '/m/projects/ProjectQuestion/',
      '/m/projects/ProjectWaitingItem/',
    ]);
  });
});
