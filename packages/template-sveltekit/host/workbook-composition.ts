import { createHash, randomUUID } from 'node:crypto';
import {
  createCookbookEngine,
  type EngineCatalog,
} from '@happyvertical/smrt-core/cookbook/engine';
import type { OnboardingProposal } from '@happyvertical/smrt-svelte/onboarding';
import type { inspectNativeWorkbook } from './workbook.js';
import { adviseWorkbook, type WorkbookAdvice } from './workbook-advisor.js';

export type CompositionSource = {
  inspection: Awaited<ReturnType<typeof inspectNativeWorkbook>>;
  draftDigest: string;
};
export type StoredComposition = {
  proposal: OnboardingProposal;
  originalHints: WorkbookAdvice['mappingHints'];
  sourceDraftDigest: string | null;
  providerIdentity?: string;
};

function documentFor(catalog: EngineCatalog, recipeIds: string[]) {
  const engine = createCookbookEngine({ catalog });
  if (recipeIds.length) {
    const result = engine.run({
      name: 'add_recipes',
      input: { ids: recipeIds },
    });
    if (!result.ok || engine.snapshot().unavailable.length) return null;
  }
  return engine.cookbook();
}

export function createCompositionProposal(
  catalog: EngineCatalog,
  providerIdentity: string | undefined,
  uploadId: string | null,
  source: CompositionSource | null,
): StoredComposition | null {
  const advice = source && adviseWorkbook(source.inspection, catalog);
  const document = documentFor(catalog, advice?.recipeIds ?? []);
  if (!document) return null;
  const selected = new Set(document.recipes);
  const recipes = catalog.recipes
    .filter((recipe) => documentFor(catalog, [recipe.id]) !== null)
    .map((recipe) => {
      const id = recipe.id;
      return {
        id,
        label: recipe.label,
        reason:
          advice?.evidence.find((item) => item.recipeId === id)?.reason ??
          (selected.has(id)
            ? 'Required by the proposed app.'
            : 'Available to add to your app.'),
        selected: selected.has(id),
      };
    });
  const originalHints = advice?.mappingHints ?? [];
  return {
    proposal: {
      id: randomUUID(),
      uploadId,
      sourceDigest: source?.inspection.sourceDigest ?? null,
      sourceAvailable: true,
      title: document.name ?? 'Your app',
      recipes,
      evidence: advice?.evidence ?? [],
      uncertainties: advice?.uncertainties ?? [],
      mappingHints: originalHints,
    },
    originalHints,
    sourceDraftDigest: source?.draftDigest ?? null,
    providerIdentity,
  };
}

export function compositionSourceCurrent(
  stored: StoredComposition,
  providerIdentity: string | undefined,
  source: CompositionSource | null,
): boolean {
  if (stored.providerIdentity !== providerIdentity) return false;
  if (!stored.proposal.uploadId) return stored.proposal.sourceDigest === null;
  return (
    !!source &&
    source.inspection.sourceDigest === stored.proposal.sourceDigest &&
    source.draftDigest === stored.sourceDraftDigest
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function editHints(
  stored: StoredComposition,
  input: unknown,
  source: CompositionSource | null,
): OnboardingProposal['mappingHints'] | null {
  if (input === undefined) return stored.proposal.mappingHints;
  if (!Array.isArray(input) || input.length !== stored.originalHints.length)
    return null;
  const hints: OnboardingProposal['mappingHints'] = [];
  for (const [index, original] of stored.originalHints.entries()) {
    const edited: unknown = input[index];
    if (
      !record(edited) ||
      edited.sheet !== original.sheet ||
      edited.headerRow !== original.headerRow ||
      edited.role !== original.role ||
      edited.recipeId !== original.recipeId ||
      !record(edited.fields)
    )
      return null;
    const fields: Record<string, number> = {};
    const allowed = new Set([
      ...Object.keys(original.fields),
      ...original.missing.filter((key) => /^[A-Za-z][A-Za-z0-9]*$/.test(key)),
    ]);
    const columns = new Set(
      source?.inspection.sheets
        .find((sheet) => sheet.name === original.sheet)
        ?.regions.filter((region) =>
          region.headerRows.includes(original.headerRow),
        )
        .flatMap((region) => region.columns.map((column) => column.column)) ??
        [],
    );
    for (const [key, column] of Object.entries(edited.fields)) {
      if (
        !allowed.has(key) ||
        typeof column !== 'number' ||
        !Number.isInteger(column) ||
        !columns.has(column)
      )
        return null;
      fields[key] = column;
    }
    hints.push({
      ...original,
      fields,
      missing: [
        ...original.missing.filter((key) => !allowed.has(key)),
        ...[...allowed].filter((key) => !(key in fields)),
      ],
    });
  }
  return hints;
}

/** Owner edits select from the trusted suggestions and can change column
 * assignments only to actual columns in the inspected regions. */
export function editCompositionProposal(
  catalog: EngineCatalog,
  stored: StoredComposition,
  source: CompositionSource | null,
  recipeIds: unknown,
  mappingHints: unknown,
): StoredComposition | null {
  if (
    !Array.isArray(recipeIds) ||
    recipeIds.some(
      (id) =>
        typeof id !== 'string' ||
        !stored.proposal.recipes.some((recipe) => recipe.id === id),
    ) ||
    new Set(recipeIds).size !== recipeIds.length
  )
    return null;
  const document = documentFor(catalog, recipeIds);
  const hints = editHints(stored, mappingHints, source);
  if (!document || !hints) return null;
  const selected = new Set(document.recipes);
  if (
    [...selected].some(
      (id) => !stored.proposal.recipes.some((recipe) => recipe.id === id),
    )
  )
    return null;
  return {
    ...stored,
    proposal: {
      ...stored.proposal,
      id: randomUUID(),
      recipes: stored.proposal.recipes.map((recipe) => ({
        ...recipe,
        selected: selected.has(recipe.id),
      })),
      mappingHints: hints,
    },
  };
}

export function resolveCompositionProposal(
  catalog: EngineCatalog,
  stored: StoredComposition,
) {
  const { proposal } = stored;
  const document = documentFor(
    catalog,
    proposal.recipes
      .filter((recipe) => recipe.selected)
      .map((recipe) => recipe.id),
  );
  if (!document) return null;
  return {
    id: proposal.id,
    name: proposal.title,
    document,
    identity: createHash('sha256')
      .update(JSON.stringify({ stored, document }))
      .digest('hex'),
  };
}
