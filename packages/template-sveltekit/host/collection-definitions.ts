export interface CookbookCollectionDefinition {
  name?: string;
  objectRef: string;
  replacedQualifiedNames?: readonly string[];
}

/** Prefer the effective model or its declared replacement over a shared route. */
export function findCookbookCollection<T extends CookbookCollectionDefinition>(
  definitions: readonly T[],
  ref: string,
  collection?: string | null,
): T | undefined {
  return (
    definitions.find(({ objectRef }) => objectRef === ref) ??
    definitions.find(({ replacedQualifiedNames }) =>
      replacedQualifiedNames?.includes(ref),
    ) ??
    (collection
      ? definitions.find(({ name }) => name === collection)
      : undefined)
  );
}
