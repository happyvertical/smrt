/** Adapts the existing generated REST fetchers to the screens' transport-neutral source. */

import {
  createDefinitionFetchers,
  type SmrtCrudFetchers,
  type SmrtWebCollectionDefinition,
  SmrtWebRequestError,
  throwIfSmrtWebError,
  unwrapItemResult,
  unwrapListResult,
} from '@happyvertical/smrt-web';
import { containsPattern } from '../../internal/like.js';
import { withScreenRecordPresentation } from './record-presentation.js';
import type {
  RecipeScreensSource,
  ScreenCollectionDefinition,
  ScreenRecord,
  ScreenReferenceSources,
} from './types.js';

/** REST metadata is optional for adapters, separate from transport-neutral screens. */
type RestDefinition = ScreenCollectionDefinition & {
  endpoint?: SmrtWebCollectionDefinition['endpoint'];
  actions?: Readonly<SmrtWebCollectionDefinition['actions']>;
  toolDescriptors?: SmrtWebCollectionDefinition['toolDescriptors'];
};

export function createRecipeScreensSource(
  definition: RestDefinition,
  fetchers: Pick<SmrtCrudFetchers, 'list'> & Partial<SmrtCrudFetchers>,
  options: {
    allPages?: boolean;
    filter?: { field: string; value: string };
  } = {},
): RecipeScreensSource {
  const name = definition.name ?? definition.objectRef;
  const projectionParams = definition.displayLabelProjection?.fallbackKey
    ? { presentation: 'displayLabel' as const }
    : undefined;
  const canRetainPresentation = (payload: unknown) =>
    projectionParams !== undefined &&
    fetchers.hasDisplayLabelPresentation?.(payload) === true;
  const readProjection = (
    payload: ScreenRecord,
    retainPresentation: boolean,
  ): ScreenRecord => {
    if (
      !projectionParams ||
      !Object.hasOwn(payload, 'data') ||
      Object.keys(payload).some(
        (key) => key !== 'data' && key !== 'presentation',
      )
    )
      return withScreenRecordPresentation(payload);
    const row = unwrapItemResult(payload, `presentation(${name})`);
    return withScreenRecordPresentation(
      row,
      retainPresentation ? payload : undefined,
    );
  };
  const readRows = (payload: unknown) => {
    const retainPresentation = canRetainPresentation(payload);
    return unwrapListResult(payload, name).map((item) =>
      readProjection(item, retainPresentation),
    );
  };
  const allowed = (action: string) =>
    definition.actions?.includes(action) === true;
  const inScope = (row: ScreenRecord) =>
    !options.filter ||
    String(row[options.filter.field] ?? '') === options.filter.value;
  const writeValues = (values: Record<string, unknown>) =>
    options.filter
      ? { ...values, [options.filter.field]: options.filter.value }
      : values;
  const source: RecipeScreensSource = {
    list: async () => {
      if (!options.allPages)
        return readRows(
          await (projectionParams
            ? fetchers.list(projectionParams)
            : fetchers.list()),
        ).filter(inScope);
      const rows: ScreenRecord[] = [];
      // A keyed menu entry can have matching rows beyond the first REST page.
      for (let page = 0; page < 40; page++) {
        const items = readRows(
          await fetchers.list({
            limit: 500,
            offset: page * 500,
            ...projectionParams,
          }),
        );
        rows.push(...items.filter(inScope));
        if (items.length < 500) break;
      }
      return rows;
    },
  };
  const label = definition.displayLabelField;
  if (label && Object.hasOwn(definition.fields, label) && allowed('list')) {
    source.search = async ({ query, offset, limit }) => {
      // Ask for one extra row to detect the next page without relying on a transport-specific count.
      const rows = readRows(
        await fetchers.list({
          ...projectionParams,
          limit: limit + 1,
          offset,
          orderBy: `${label} ASC, ${definition.idField ?? 'id'} ASC`,
          ...(query.trim()
            ? {
                where: {
                  [label]: { op: 'like', value: containsPattern(query.trim()) },
                },
              }
            : {}),
        }),
      );
      return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
    };
  }
  // Screens accept raw record IDs; generated and custom fetchers receive one encoded segment.
  if (fetchers.get && allowed('get')) {
    source.get = async (id) => {
      try {
        const payload = projectionParams
          ? await fetchers.get?.(encodeURIComponent(id), projectionParams)
          : await fetchers.get?.(encodeURIComponent(id));
        const row = unwrapItemResult(payload, `get(${name})`);
        return inScope(row)
          ? withScreenRecordPresentation(
              row,
              canRetainPresentation(payload) ? payload : undefined,
            )
          : undefined;
      } catch (error) {
        if (error instanceof SmrtWebRequestError && error.status === 404)
          return undefined;
        throw error;
      }
    };
  }
  if (fetchers.create && allowed('create'))
    source.create = async (values) =>
      unwrapItemResult(
        await fetchers.create?.(writeValues(values)),
        `create(${name})`,
      );
  if (fetchers.update && allowed('update'))
    source.update = async (id, values) =>
      unwrapItemResult(
        await fetchers.update?.(encodeURIComponent(id), writeValues(values)),
        `update(${name})`,
      );
  if (fetchers.delete && allowed('delete'))
    source.delete = async (id) => {
      throwIfSmrtWebError(
        await fetchers.delete?.(encodeURIComponent(id)),
        `delete(${name})`,
      );
    };
  if (fetchers.custom)
    source.action = async (id, action, args = {}) => {
      if (!allowed(action))
        throw new Error(`${name} does not offer the action '${action}'`);
      const route = definition.toolDescriptors?.find(
        (tool) => tool.action === action,
      )?.route;
      const payload = throwIfSmrtWebError(
        await fetchers.custom?.(
          action,
          route?.optionsBag ? { id, options: args } : { ...args, id },
          route,
        ),
        `${action}(${name})`,
      );
      return payload && typeof payload === 'object' && 'result' in payload
        ? payload.result
        : payload;
    };
  return source;
}

/** Resolve a cookbook menu entry over generated REST metadata, including keyed row filters. */
export function createRecipeScreenEntry(
  definitions: Readonly<Record<string, RestDefinition>>,
  entry: { model: string; filter?: { field: string; value: string } | null },
  options: { fetch?: typeof fetch; basePath?: string } = {},
): {
  definition: RestDefinition;
  source: RecipeScreensSource;
} | null {
  const definition = Object.values(definitions).find(
    (candidate) => candidate.objectRef === entry.model,
  );
  if (!definition?.endpoint) return null;
  return {
    definition,
    source: createRecipeScreensSource(
      definition,
      createDefinitionFetchers(
        {
          name: definition.name ?? definition.className,
          endpoint: definition.endpoint,
        },
        options.basePath ?? '/api',
        options.fetch,
      ),
      { allPages: true, ...(entry.filter ? { filter: entry.filter } : {}) },
    ),
  };
}

/** Build once for an app's exposed definitions, then pass the map to RecipeScreens.references. */
export function createRecipeScreenReferences(
  definitions: Readonly<Record<string, RestDefinition>>,
  options: {
    basePath?: string;
    fetch?: typeof fetch;
    hrefFor?: (
      definition: ScreenCollectionDefinition,
      id: string,
    ) => string | undefined;
  } = {},
): ScreenReferenceSources {
  return Object.fromEntries(
    Object.entries(definitions).flatMap(([name, definition]) => {
      if (!definition.endpoint || !definition.actions?.includes('list'))
        return [];
      const source = createRecipeScreensSource(
        definition,
        createDefinitionFetchers(
          { name, endpoint: definition.endpoint },
          options.basePath ?? '/api',
          options.fetch,
        ),
      );
      return [
        [
          name,
          {
            definition,
            source,
            ...(options.hrefFor
              ? { href: (id: string) => options.hrefFor?.(definition, id) }
              : {}),
          },
        ],
      ];
    }),
  );
}
