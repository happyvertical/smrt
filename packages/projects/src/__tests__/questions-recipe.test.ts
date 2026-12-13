import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROJECT_QUESTION_BADGE_COUNTS } from '../svelte/questions/badges.js';
import * as screens from '../svelte/questions/index.js';

const manifest = (file: string) =>
  JSON.parse(
    readFileSync(new URL(`../manifest/${file}`, import.meta.url), 'utf8'),
  );

describe('the projects.questions recipe', () => {
  const recipe = manifest('questions.manifest.json').recipes.find(
    (entry: { id: string }) => entry.id === 'projects.questions',
  );

  it('is in the questions-only manifest with two counted entries', () => {
    expect(recipe.nav.map((entry: { label: string }) => entry.label)).toEqual([
      'Questions',
      'Waiting',
    ]);
    expect(
      recipe.nav.map(
        (entry: { badge: { count: string } }) => entry.badge.count,
      ),
    ).toEqual([
      PROJECT_QUESTION_BADGE_COUNTS.questions,
      PROJECT_QUESTION_BADGE_COUNTS.waiting,
    ]);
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
