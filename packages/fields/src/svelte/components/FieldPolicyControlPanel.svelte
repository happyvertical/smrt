<script lang="ts">
import { L } from '../i18n.remaining.js';
import { validationMessages } from '../i18n.validation.js';

import { useI18n as useUIText } from '../i18n-context.js';
import {
  type FieldPolicyFeedback,
  fieldPolicyFeedbackFromCause,
  fieldPolicyFeedbackText,
  fieldPolicyHelp,
  fieldPolicyLabel,
} from '../interface-text.js';

const localeStore = useUIText();
const { t: uiText } = localeStore;

/**
 * Main-content tenant-admin destination for field defaults. The host supplies
 * the SettingsCatalog shell and generated-client adapter, keeping this package
 * independent of both smrt-svelte and smrt-web.
 */
import { Button } from '@happyvertical/smrt-ui/ui';
import type { Component, Snippet } from 'svelte';
import type {
  FieldPolicyDetailItem,
  FieldPolicySettingsCatalogData,
  FieldPolicySettingsCatalogPage,
} from '../../settings-catalog.js';
import type {
  FieldPolicyAuditSnapshot,
  FieldPolicyEditorState,
} from '../../types.js';
import {
  editorStateFeedback,
  isFieldPolicyEditorState,
} from '../field-policy-editor.js';
import {
  auditObjectRefs,
  decorateCatalogPage,
  type FieldPolicyControlPanelAdapter,
  type FieldPolicyLayerCell,
  fieldPolicyCatalogPreservedParams,
  fieldPolicyRollup,
  orgRowIdsForObject,
  prunableDriftRows,
} from '../settings-catalog.js';
import type { FieldPolicySuggestionAdapter } from '../suggestions.js';
import FieldPolicyEditor from './FieldPolicyEditor.svelte';
import FieldPolicySuggestionQueue from './FieldPolicySuggestionQueue.svelte';

export interface FieldPolicyCatalogComponentProps {
  /** Settings catalog page including items and selection state. */
  page: FieldPolicySettingsCatalogPage;
  /** Base URL for navigation and links within the catalog. */
  baseUrl: string;
  /** Render snippet for the detail panel content. */
  detail: Snippet<[{ item: FieldPolicyDetailItem }]>;
  /** Query parameters to preserve in catalog navigation links. */
  preservedParams?: Record<string, string>;
  /** Placeholder text for the catalog search input. */
  searchPlaceholder?: string;
}

export interface FieldPolicyControlPanelProps {
  data: FieldPolicySettingsCatalogData;
  adapter: FieldPolicyControlPanelAdapter;
  catalog: Component<FieldPolicyCatalogComponentProps>;
  baseUrl: string;
  permissions?: readonly string[];
  heading?: string;
  onchanged?: () => void;
  confirmAction?: (message: string) => boolean | Promise<boolean>;
  /** Optional reviewed-suggestion queue transport. */
  suggestionAdapter?: FieldPolicySuggestionAdapter;
}

let {
  data,
  adapter,
  catalog,
  baseUrl,
  permissions,
  heading: headingProp,
  onchanged,
  confirmAction,
  suggestionAdapter,
}: FieldPolicyControlPanelProps = $props();

const heading = $derived(
  headingProp ?? uiText(L['fields.field_policy_control_panel.dynamic_1']),
);

// Before client effects run (including SSR), render the server snapshot.
// Later mutations replace `audit`; prop changes continue to resync it below.
let audit = $state<FieldPolicyAuditSnapshot | null>(null);
let editorState = $state<FieldPolicyEditorState | null>(null);
let editorOpen = $state(false);
let loadingEditor = $state(false);
let busy = $state(false);
let error = $state<FieldPolicyFeedback | null>(null);
const errorText = $derived(
  error ? fieldPolicyFeedbackText(error, uiText) : null,
);
let generation = 0;
let auditGeneration = 0;

const Catalog = $derived(catalog);
const visibleAudit = $derived(audit ?? data.audit);
const canManage = $derived(
  visibleAudit.caller.canManageOrg &&
    (permissions === undefined || permissions.includes('fields.policy.manage')),
);
const selected = $derived(data.page.selected);
const decoratedPage = $derived(
  decorateCatalogPage(data.page, visibleAudit, uiText, localeStore.locale),
);
const preservedParams = $derived(fieldPolicyCatalogPreservedParams(data));

$effect(() => {
  data;
  // A prop snapshot supersedes every in-flight mutation refresh. Without this
  // invalidation, an older response can overwrite newer SSR/navigation data.
  auditGeneration++;
  audit = data.audit;
  editorState = null;
  editorOpen = false;
  error = null;
  void loadEditor();
});

async function loadEditor(): Promise<void> {
  if (!selected || !canManage) return;
  const token = ++generation;
  loadingEditor = true;
  try {
    const result = await adapter.load({ objectRef: selected.objectRef });
    if (token !== generation) return;
    if (isFieldPolicyEditorState(result, selected.objectRef)) {
      editorState = result;
    } else {
      error = editorStateFeedback(result);
    }
  } catch (cause) {
    if (token === generation)
      error = fieldPolicyFeedbackFromCause(
        cause,
        L['fields.field_policy_control_panel.dynamic_2'],
      );
  } finally {
    if (token === generation) loadingEditor = false;
  }
}

async function refreshAudit(): Promise<boolean> {
  const token = ++auditGeneration;
  const refs = auditObjectRefs(data.page);
  try {
    const refreshed = await adapter.loadAudit({ ...refs, includeDrift: true });
    if (token !== auditGeneration) return false;
    audit = refreshed;
    return true;
  } catch (cause) {
    if (token !== auditGeneration) return false;
    error = fieldPolicyFeedbackFromCause(
      cause,
      L['fields.field_policy_control_panel.dynamic_3'],
    );
    return false;
  }
}

async function confirm(message: string): Promise<boolean> {
  if (confirmAction) return await confirmAction(message);
  return typeof window !== 'undefined' && window.confirm(message);
}

async function resetOrganization(): Promise<void> {
  if (!selected || busy) return;
  const ids = orgRowIdsForObject(visibleAudit, selected.objectRef);
  if (!ids.length) return;
  if (
    !(await confirm(uiText(L['fields.field_policy_control_panel.dynamic_4'])))
  )
    return;
  busy = true;
  error = null;
  let changed = false;
  try {
    for (const id of ids) {
      await adapter.delete({ id });
      changed = true;
    }
  } catch (cause) {
    error = fieldPolicyFeedbackFromCause(
      cause,
      L['fields.field_policy_control_panel.dynamic_5'],
    );
  } finally {
    const refreshed = await refreshAudit();
    await loadEditor();
    if (changed && refreshed) onchanged?.();
    busy = false;
  }
}

async function prune(id: string): Promise<void> {
  if (busy) return;
  if (
    !(await confirm(uiText(L['fields.field_policy_control_panel.dynamic_6'])))
  )
    return;
  busy = true;
  error = null;
  try {
    await adapter.delete({ id });
    if (await refreshAudit()) onchanged?.();
  } catch (cause) {
    error = fieldPolicyFeedbackFromCause(
      cause,
      L['fields.field_policy_control_panel.dynamic_7'],
    );
  } finally {
    busy = false;
  }
}

async function editorMutated(): Promise<void> {
  if (await refreshAudit()) {
    await loadEditor();
    onchanged?.();
  }
}

function valueText(cell: FieldPolicyLayerCell): string {
  if (!cell.hasDefault)
    return uiText(L['fields.field_policy_control_panel.dynamic_8']);
  try {
    return JSON.stringify(cell.defaultValue) ?? 'undefined';
  } catch {
    return String(cell.defaultValue);
  }
}

async function suggestionChanged(): Promise<void> {
  if (await refreshAudit()) {
    await loadEditor();
    onchanged?.();
  }
}
function driftReasonText(reason: string): string {
  if (reason === 'unknown-object')
    return uiText(L['fields.policy.drift_unknown_object']);
  if (reason === 'unknown-field')
    return uiText(L['fields.policy.drift_unknown_field']);
  if (reason === 'excluded-field')
    return uiText(validationMessages['fields.policy.drift_excluded_field']);
  return reason;
}
</script>

{#if canManage}
  <section class="smrt-field-policy-control-panel__root" aria-label={heading} data-smrt-component="FieldPolicyControlPanel">
    <header>
      <h1>{heading}</h1>
      <p>{uiText(L["fields.field_policy_control_panel.copy_1"])}</p>
    </header>
    {#if errorText}<p class="smrt-field-policy-control-panel__error" data-smrt-part="error" role="alert">{errorText}</p>{/if}
    <Catalog page={decoratedPage} {baseUrl} {preservedParams} searchPlaceholder={uiText(L["fields.field_policy_control_panel.copy_2"])}>
      {#snippet detail({ item }: { item: FieldPolicyDetailItem })}
        {@const rollup = fieldPolicyRollup(visibleAudit, item.objectRef, item.fieldName)}
        <article class="smrt-field-policy-control-panel__detail" data-smrt-part="body">
          <h2>{fieldPolicyLabel(rollup.resolved, uiText, item.label)}</h2>
          <p>{fieldPolicyHelp(rollup.resolved, uiText, item.description ?? null) ?? uiText(L["fields.field_policy_control_panel.dynamic_9"])}</p>
          <dl class="smrt-field-policy-control-panel__layers" data-smrt-part="group">
            <div><dt>{uiText(L["fields.field_policy_control_panel.copy_3"])} {rollup.code.contributed ? uiText(L["fields.policy.override"]) : uiText(L["fields.policy.inherited"])}</dt><dd><code>{valueText(rollup.code)}</code> · {uiText(L[`fields.policy.visibility_${rollup.code.visibility}`])}{rollup.code.locked ? uiText(L["fields.field_policy_control_panel.dynamic_10"]) : ''}</dd></div>
            <div><dt>{uiText(L["fields.field_policy_control_panel.copy_4"])} {rollup.app.contributed ? uiText(L["fields.policy.override"]) : uiText(L["fields.policy.inherited"])}</dt><dd><code>{valueText(rollup.app)}</code> · {uiText(L[`fields.policy.visibility_${rollup.app.visibility}`])}{rollup.app.locked ? uiText(L["fields.field_policy_control_panel.dynamic_11"]) : ''}</dd></div>
            <div><dt>{uiText(L["fields.field_policy_control_panel.copy_5"])} {rollup.org.contributed ? uiText(L["fields.policy.override"]) : uiText(L["fields.policy.inherited"])}</dt><dd><code>{valueText(rollup.org)}</code> · {uiText(L[`fields.policy.visibility_${rollup.org.visibility}`])}{rollup.org.locked ? uiText(L["fields.field_policy_control_panel.dynamic_12"]) : ''}</dd></div>
            <div><dt>{uiText(L["fields.field_policy_control_panel.copy_6"])}</dt><dd>{uiText(L[rollup.userCount === 1 ? "fields.policy.personal_one" : "fields.policy.personal_other"], { count: localeStore.number(rollup.userCount) })}</dd></div>
          </dl>
          {#if rollup.orgRow}<p>{uiText(L["fields.policy.org_changed"], {time: rollup.orgRow.updatedAt ? localeStore.date(rollup.orgRow.updatedAt) : uiText(L["fields.policy.unknown"]), author: rollup.orgRow.updatedBy ? uiText(L["fields.policy.changed_by"], { name: rollup.orgRow.updatedBy }) : ""})}</p>{/if}
          {#if rollup.appRow}<p>{uiText(L["fields.policy.app_readonly"], {author: rollup.appRow.updatedBy ? uiText(L["fields.policy.app_author"], { name: rollup.appRow.updatedBy }) : ""})}</p>{/if}
          <div class="smrt-field-policy-control-panel__actions" data-smrt-part="actions">
            <Button type="button" disabled={busy || loadingEditor || !editorState} onclick={() => editorOpen = true}>{uiText(L["fields.field_policy_control_panel.copy_10"])}</Button>
            <Button type="button" variant="ghost" disabled={busy || orgRowIdsForObject(visibleAudit, item.objectRef).length === 0} onclick={resetOrganization}>{uiText(L["fields.field_policy_control_panel.copy_11"])}</Button>
          </div>
        </article>
      {/snippet}
    </Catalog>
    {#if editorOpen && editorState && selected}
      <FieldPolicyEditor
        state={editorState}
        {adapter}
        fields={selected.fields}
        onclose={() => editorOpen = false}
        onmutated={editorMutated}
      />
    {/if}
    {#if suggestionAdapter}
      <FieldPolicySuggestionQueue
        adapter={suggestionAdapter}
        objectRefs={auditObjectRefs(data.page).objectRefs}
        onchanged={suggestionChanged}
      />
    {/if}
    {#if prunableDriftRows(visibleAudit).length}
      <section class="smrt-field-policy-control-panel__drift" data-smrt-part="group" aria-label={uiText(L["fields.field_policy_control_panel.copy_12"])}>
        <h2>{uiText(L["fields.field_policy_control_panel.copy_13"])}</h2>
        <p>{uiText(L["fields.field_policy_control_panel.copy_14"])}</p>
        <ul>
          {#each prunableDriftRows(visibleAudit) as row (row.id)}
            <li><code>{row.objectRef}.{row.fieldName}</code> — {driftReasonText(row.reason)} <Button type="button" variant="ghost" disabled={busy} onclick={() => prune(row.id)}>{uiText(L["fields.field_policy_control_panel.copy_15"])}</Button></li>
          {/each}
        </ul>
      </section>
    {/if}
  </section>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-field-policy-control-panel__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-field-policy-control-panel__layers {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  .smrt-field-policy-control-panel__layers div {
    display: grid;
    grid-template-columns: 10rem minmax(0, 1fr);
    gap: var(--smrt-spacing-2);
  }
  .smrt-field-policy-control-panel__layers dd {
    margin: 0;
  }
  .smrt-field-policy-control-panel__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-field-policy-control-panel__drift ul {
    display: grid;
    gap: var(--smrt-spacing-2);
    padding-inline-start: var(--smrt-spacing-5);
  }
}

@layer smrt.theme {
  .smrt-field-policy-control-panel__root header p, .smrt-field-policy-control-panel__detail > p {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-field-policy-control-panel__error {
    color: var(--smrt-color-error);
  }
  .smrt-field-policy-control-panel__layers dt {
    font-weight: 600;
  }
}

</style>
