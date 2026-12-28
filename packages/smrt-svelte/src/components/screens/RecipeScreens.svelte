<script lang="ts">
/**
 * RecipeScreens - list, view, create and edit for any model, derived from its
 * manifest definition and resolved field policy (#3718). It is the default
 * screen set for a package that ships models but no consumer UI: tags, facts,
 * secrets, profiles, reports, prompts and the like.
 *
 * It composes `ListScreen`, `RecordScreen` (view and edit, the record view
 * with its related-records overview) and `EditForm` (create) over a
 * transport-neutral `source` (list / get / create / update / delete). The
 * `view` and `recordId` props are bindable so an app can mirror them into its
 * router (`onnavigate` fires on every user navigation); left unbound, the
 * component keeps its own state. An operation is offered only when the source
 * implements it and `can` has not turned it off, so a read-only source yields
 * a read-only screen set.
 */
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { type Component, untrack } from 'svelte';
import { M } from '../../i18n/strings.screens.js';
import CookbookSurface from '../cookbook/CookbookSurface.svelte';
import { tryGetCookbookContext } from '../cookbook/context.js';
import { parseRecipeExportRef } from '../overview/recipe-widgets.js';
import EditForm from './EditForm.svelte';
import { screenActionName, screenTitles } from './fields.js';
import ListScreen from './ListScreen.svelte';
import RecordScreen from './RecordScreen.svelte';
import { deriveScreenRelations } from './relations.js';
import { createRecipeScreenReferences } from './source.js';
import type {
  RecipeScreensProps,
  RecipeScreensSource,
  RecipeScreenView,
  ScreenCollectionDefinition,
  ScreenPolicy,
  ScreenRecord,
} from './types.js';

let {
  entryId,
  surfacePath,
  surfaceProps = {},
  definition: suppliedDefinition,
  references,
  policy: suppliedPolicy,
  source,
  view = $bindable<RecipeScreenView>('list'),
  recordId = $bindable<string | null>(null),
  title,
  columns,
  fields,
  currency,
  locale,
  can = {},
  onnavigate,
  definitions,
  record: recordProps = {},
}: RecipeScreensProps = $props();

const cookbookContext = tryGetCookbookContext();
const definition = $derived(
  cookbookContext?.screenDefinition?.(suppliedDefinition, entryId) ??
    suppliedDefinition,
);
const policy = $derived(
  suppliedPolicy ??
    cookbookContext?.fieldPolicy?.(definition) ??
    cookbookContext?.fieldPolicies?.[definition.objectRef] ??
    null,
);
let surfaceComponent = $state.raw<Component<Record<string, unknown>> | null>(
  null,
);
const routeSurface = $derived.by(() => {
  if (!cookbookContext || (view !== 'list' && !surfacePath)) return undefined;
  const entry = entryId
    ? cookbookContext.shell.entries.get(entryId)
    : [...cookbookContext.shell.entries.values()].find(
        (e) =>
          e.model.id === definition.objectRef ||
          definition.replacedQualifiedNames?.includes(e.model.id),
      );
  return cookbookContext.shell.routes.find(
    (route) =>
      route.recipeId === entry?.recipeId &&
      route.path === (surfacePath ?? entry?.path),
  );
});
$effect(() => {
  const ref = routeSurface && parseRecipeExportRef(routeSurface.export);
  const resolve = cookbookContext?.resolveExport;
  surfaceComponent = null;
  if (!ref || !resolve) return;
  let cancelled = false;
  void Promise.resolve(resolve(ref.specifier, ref.exportName))
    .then((loaded) => {
      const value =
        loaded && typeof loaded === 'object' && 'default' in loaded
          ? loaded.default
          : loaded;
      if (!cancelled && typeof value === 'function')
        surfaceComponent = value as Component<Record<string, unknown>>;
    })
    .catch(() => {
      /* The generic screen is the unavailable-surface fallback. */
    });
  return () => {
    cancelled = true;
  };
});

/**
 * Panels the app's recipes add to this model's record page (#6497). An app
 * model can replace two models that offer the same panel: it is shown once.
 */
const recordPanels = $derived(
  (cookbookContext?.shell.recordPanels ?? []).filter(
    ({ model, export: panel }, index, all) => {
      const applies = (id: string) =>
        id === definition.objectRef ||
        definition.replacedQualifiedNames?.includes(id);
      return (
        applies(model) &&
        all.findIndex((o) => o.export === panel && applies(o.model)) === index
      );
    },
  ),
);

const screenI18n = useI18n();
const { t } = screenI18n;
const referenceSources = $derived(
  references ?? createRecipeScreenReferences(definitions ?? {}),
);

const titles = $derived(
  screenTitles(definition, { translate: t, hasMessage: screenI18n.hasMessage }),
);
const idField = $derived(definition.idField ?? 'id');
const allowCreate = $derived(can.create !== false && !!source.create);
const allowUpdate = $derived(can.update !== false && !!source.update);
const allowDelete = $derived(can.delete !== false && !!source.delete);
const relations = $derived(
  definitions
    ? deriveScreenRelations(definitions, definition.objectRef, {
        translate: t,
        hasMessage: screenI18n.hasMessage,
        policies: Object.fromEntries(
          Object.values(definitions).flatMap((definition) => {
            const policy =
              cookbookContext?.fieldPolicy?.(definition) ??
              cookbookContext?.fieldPolicies?.[definition.objectRef];
            return policy ? [[definition.objectRef, policy]] : [];
          }),
        ),
      })
    : [],
);

// Keep immutable transport identities so request-local presentation sidecars survive.
let listSnapshot = $state.raw<{
  source: RecipeScreensSource;
  objectRef: string;
  rows: readonly ScreenRecord[];
}>();
const rows = $derived(
  listSnapshot?.source === source &&
    listSnapshot.objectRef === definition.objectRef
    ? listSnapshot.rows
    : [],
);
let loading = $state(true);
let loadFailed = $state(false);
let saving = $state(false);
let deleting = $state(false);
let listToken = 0;

async function refresh(): Promise<void> {
  const from = source;
  const objectRef = definition.objectRef;
  const token = ++listToken;
  const isCurrent = () =>
    token === listToken &&
    source === from &&
    definition.objectRef === objectRef;
  loading = true;
  loadFailed = false;
  try {
    const next = await from.list();
    if (isCurrent()) listSnapshot = { source: from, objectRef, rows: next };
  } catch {
    if (isCurrent()) loadFailed = true;
  } finally {
    if (isCurrent()) loading = false;
  }
}

$effect(() => {
  void source;
  void definition.objectRef;
  listSnapshot = undefined;
  untrack(() => void refresh());
  return () => {
    ++listToken;
  };
});

let fetchToken = 0;
let detail = $state.raw<{
  source: RecipeScreensSource;
  objectRef: string;
  id: string;
  row: ScreenRecord | undefined;
}>();
const scopedDetail = $derived(
  detail?.source === source &&
    detail.objectRef === definition.objectRef &&
    detail.id === recordId
    ? detail
    : undefined,
);

function isCurrentRecord(
  from: RecipeScreensSource,
  objectRef: string,
  id: string,
  token: number,
): boolean {
  return (
    token === fetchToken &&
    source === from &&
    definition.objectRef === objectRef &&
    recordId === id &&
    (view === 'view' || view === 'edit')
  );
}

/**
 * Read a record again after a change that was made. When the answer is lost the
 * page keeps showing `known`; when the record is gone, or may no longer be
 * read, it does not.
 */
async function readAgain(
  from: RecipeScreensSource,
  objectRef: string,
  id: string,
  token: number,
  known: ScreenRecord | undefined,
): Promise<void> {
  try {
    await readRecord(from, objectRef, id, token, known);
  } catch {
    // The change was made, so this is not its failure.
  }
}

async function readRecord(
  from: RecipeScreensSource,
  objectRef: string,
  id: string,
  token: number,
  known?: ScreenRecord,
): Promise<void> {
  let row: ScreenRecord | undefined;
  try {
    row = await from.get?.(id);
  } catch (error) {
    const { status } = (error ?? {}) as { status?: number };
    if (status !== 403 && status !== 404 && status !== 410) row = known;
    throw error;
  } finally {
    if (isCurrentRecord(from, objectRef, id, token)) {
      detail = { source: from, objectRef, id, row };
    }
  }
}

$effect(() => {
  const id = recordId;
  const wanted = view === 'view' || view === 'edit';
  const from = source;
  const objectRef = definition.objectRef;
  const token = ++fetchToken;
  detail = undefined;
  if (wanted && id !== null && from.get) {
    void readRecord(from, objectRef, id, token).catch(() => {
      // A rejected authoritative read settles without a record.
    });
  }
  return () => {
    ++fetchToken;
  };
});

const current = $derived<ScreenRecord | undefined>(
  recordId === null
    ? undefined
    : source.get
      ? scopedDetail?.row
      : (scopedDetail?.row ??
        rows.find((row) => String(row[idField]) === recordId)),
);
const resolving = $derived(
  (view === 'view' || view === 'edit') &&
    recordId !== null &&
    !current &&
    (source.get ? scopedDetail === undefined : loading),
);

function navigate(next: RecipeScreenView, id: string | null = null): void {
  view = next;
  recordId = id;
  onnavigate?.(next, id);
}

function idOf(record: ScreenRecord | undefined): string | null {
  const value = record?.[idField];
  return value === undefined || value === null ? null : String(value);
}

async function create(values: Record<string, unknown>): Promise<void> {
  saving = true;
  try {
    const created = await source.create?.(values);
    await refresh();
    const id = idOf(created);
    if (id) navigate('view', id);
    else navigate('list');
  } finally {
    saving = false;
  }
}

async function update(values: Record<string, unknown>): Promise<void> {
  const id = recordId;
  if (id === null) return;
  const from = source;
  const objectRef = definition.objectRef;
  const previousRead = fetchToken;
  saving = true;
  try {
    const updated = await from.update?.(id, values);
    if (!isCurrentRecord(from, objectRef, id, previousRead)) return;
    const token = ++fetchToken;
    // A same-id edit must refresh its own snapshot without affecting a later view.
    if (from.get)
      await readAgain(from, objectRef, id, token, updated ?? current);
    else detail = { source: from, objectRef, id, row: updated };
    if (!isCurrentRecord(from, objectRef, id, token)) return;
    await refresh();
    if (isCurrentRecord(from, objectRef, id, token)) navigate('view', id);
  } finally {
    saving = false;
  }
}

/**
 * A panel changed the record: show its new status and amounts, in the list too
 * when the record was left meanwhile.
 */
async function reread(): Promise<void> {
  const id = recordId;
  if (id !== null)
    await readAgain(source, definition.objectRef, id, ++fetchToken, current);
  await refresh();
}

async function remove(): Promise<void> {
  if (recordId === null) return;
  deleting = true;
  try {
    await source.delete?.(recordId);
    await refresh();
    navigate('list');
  } finally {
    deleting = false;
  }
}
</script>

{#snippet panels()}
  {#each recordPanels as panel (panel.export)}
    <section aria-label={panel.label} data-recipe={panel.recipeId}>
      <CookbookSurface
        reference={panel.export}
        props={{ record: current, source, locale, onchanged: reread }}
      />
    </section>
  {/each}
{/snippet}

<div class="smrt-recipe-screens" data-smrt-component="RecipeScreens">
  {#if surfaceComponent && routeSurface}
    {@const Surface = surfaceComponent}
    <Surface {definition} {policy} {source} {view} {recordId} {...surfaceProps} />
  {:else if view === 'create' && allowCreate}
    <EditForm
        references={referenceSources}
        {definition}
        {policy}
        {currency}
        {fields}
        submitting={saving}
        onsubmit={create}
        oncancel={() => navigate('list')}
      />
  {:else if (view === 'view' || view === 'edit') && recordId !== null}
    {#if current}
      {#key definition.objectRef}
        <RecordScreen
          references={referenceSources}
          {definition}
          {policy}
          {currency}
          {locale}
          {fields}
          {relations}
          record={current}
          mode={view === 'edit' && allowUpdate ? 'edit' : 'view'}
          {deleting}
          submitting={saving}
          onback={() => navigate('list')}
          onedit={allowUpdate ? () => navigate('edit', recordId) : undefined}
          oncancel={() => navigate('view', recordId)}
          onsave={allowUpdate ? update : undefined}
          ondelete={allowDelete ? remove : undefined}
          children={recordPanels.length > 0 ? panels : undefined}
          {...recordProps}
        />
      {/key}
    {:else if !resolving}
      <Alert variant="warning">{t(M['ui.screens.not_found'])}</Alert>
      <Button variant="ghost" onclick={() => navigate('list')}>
        {t(M['ui.screens.back'], { name: screenActionName(definition, titles.plural, 'plural') })}
      </Button>
    {/if}
  {:else}
    <ListScreen
      references={referenceSources}
      {definition}
      {policy}
      {rows}
      {title}
      {columns}
      {currency}
      {locale}
      {loading}
      error={loadFailed ? t(M['ui.screens.load_failed']) : null}
      onretry={() => void refresh()}
      onselect={(row) => {
        const id = idOf(row);
        if (id) navigate('view', id);
      }}
      oncreate={allowCreate ? () => navigate('create') : undefined}
    />
  {/if}
</div>
