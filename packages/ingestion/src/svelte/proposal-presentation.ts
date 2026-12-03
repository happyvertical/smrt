import type { ProposalCatalogEntry } from '../proposal-dto.js';
/** Reviewer projection only: canonical schemas, instructions and IDs stay intact. */
export function proposalCatalogPresentation(
  entry: ProposalCatalogEntry,
  translator: { hasMessage(key: string): boolean; t(key: string): string },
): ProposalCatalogEntry {
  return {
    ...entry,
    label:
      entry.labelKey && translator.hasMessage(entry.labelKey)
        ? translator.t(entry.labelKey)
        : entry.label,
    description:
      entry.descriptionKey && translator.hasMessage(entry.descriptionKey)
        ? translator.t(entry.descriptionKey)
        : entry.description,
  };
}
/** Explicit handler ownership, never caption equality or mutable candidate data. */
export function proposalCandidateCaption(
  fallback: string,
  catalog: ProposalCatalogEntry | undefined,
  translator: { hasMessage(key: string): boolean; t(key: string): string },
): string {
  const key = catalog?.candidateLabelKey;
  return key && translator.hasMessage(key) ? translator.t(key) : fallback;
}
