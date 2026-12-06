<script lang="ts">
import { L } from '../i18n.remaining.js';

import { useI18n as useUIText } from '../i18n-context.js';
import {
  type FieldPolicyFeedback,
  fieldPolicyFeedbackFromCause,
  fieldPolicyFeedbackText,
} from '../interface-text.js';

const { t: uiText } = useUIText();

import type { Snippet } from 'svelte';
import type { FieldPolicyEditorState } from '../../types.js';
import {
  editorStateFeedback,
  type FieldPolicyEditorAdapter,
  type FieldPolicyOrganizationScope,
  isFieldPolicyEditorState,
} from '../field-policy-editor.js';
import {
  type FieldPolicyGearController,
  setFieldPolicyGearContext,
} from '../gear-context.svelte.js';
import type { FieldInputRegistry } from '../input-registry.js';
import {
  type FieldPolicySuggestionAdapter,
  parsePendingFieldPolicySuggestions,
} from '../suggestions.js';
import type { ObjectFormFieldDefinition } from '../types.js';
import FieldPolicyEditor from './FieldPolicyEditor.svelte';

interface Props {
  /** Identifier for the object whose field policies are being managed. */
  objectRef: string;
  /** Field definitions for the object being edited. */
  fields: Readonly<Record<string, ObjectFormFieldDefinition>>;
  /** Transport and mutation handler for field policy operations. */
  adapter: FieldPolicyEditorAdapter;
  /** Optional registry of custom field input components. */
  inputRegistry?: FieldInputRegistry;
  /** Hosts in an app-wide context pass app; tenant hosts retain the default. */
  organizationScope?: FieldPolicyOrganizationScope;
  /** Optional reviewed-suggestion transport for the gear badge. */
  suggestionAdapter?: FieldPolicySuggestionAdapter;
  children?: Snippet;
}

let {
  objectRef,
  fields,
  adapter,
  inputRegistry,
  organizationScope = 'tenant',
  suggestionAdapter,
  children,
}: Props = $props();

let editorState = $state<FieldPolicyEditorState | null>(null);
let error = $state<FieldPolicyFeedback | null>(null);
const errorText = $derived(
  error ? fieldPolicyFeedbackText(error, uiText) : null,
);
let open = $state(false);
let loading = $state(false);
let pendingSuggestionCount = $state(0);

const controller: FieldPolicyGearController = {
  get state() {
    return editorState;
  },
  get error() {
    return errorText || null;
  },
  get open() {
    return open;
  },
  get canEdit() {
    return (
      !!editorState &&
      (editorState.capabilities.manage || editorState.capabilities.personalize)
    );
  },
  get pendingSuggestionCount() {
    return pendingSuggestionCount;
  },
  show() {
    if (this.canEdit) open = true;
  },
  hide() {
    open = false;
  },
  reload,
};
setFieldPolicyGearContext(controller);

function isPermissionDenied(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    ((value as { status?: unknown }).status === 403 ||
      (value as { code?: unknown }).code === 'permission_denied' ||
      (value as { response?: { status?: unknown } }).response?.status === 403)
  );
}

async function reload(generation = ++loadGeneration): Promise<void> {
  loading = true;
  error = null;
  try {
    const result = await adapter.load({ objectRef });
    if (generation !== loadGeneration) return;
    if (isFieldPolicyEditorState(result, objectRef)) {
      editorState = result;
    } else {
      editorState = null;
      error = isPermissionDenied(result) ? null : editorStateFeedback(result);
      open = false;
    }
  } catch (cause) {
    if (generation !== loadGeneration) return;
    editorState = null;
    error = isPermissionDenied(cause)
      ? null
      : fieldPolicyFeedbackFromCause(
          cause,
          L['fields.field_policy_gear_provider.dynamic_1'],
        );
    open = false;
  } finally {
    if (generation === loadGeneration) loading = false;
  }
}

async function reloadPendingSuggestions(
  generation = ++suggestionGeneration,
): Promise<void> {
  if (!suggestionAdapter) {
    pendingSuggestionCount = 0;
    return;
  }
  try {
    const result = parsePendingFieldPolicySuggestions(
      await suggestionAdapter.pendingSuggestions({ objectRefs: [objectRef] }),
    );
    if (generation === suggestionGeneration) {
      pendingSuggestionCount = result.total;
    }
  } catch {
    // A metrics/read failure must not suppress ordinary policy editing.
    if (generation === suggestionGeneration) pendingSuggestionCount = 0;
  }
}

let loadGeneration = 0;
let suggestionGeneration = 0;
$effect(() => {
  const generation = ++loadGeneration;
  editorState = null;
  error = null;
  open = false;
  void reload(generation);
  void reloadPendingSuggestions();
  return () => {
    // A delayed transport response must never repopulate a prior object.
    if (loadGeneration === generation) loadGeneration++;
    suggestionGeneration++;
  };
});
</script>

{@render children?.()}
{#if errorText && !open}
  <p class="smrt-field-policy-gear-provider__error" role="alert" data-smrt-component="FieldPolicyGearProvider">{errorText}</p>
{/if}
{#if open && editorState}
  <FieldPolicyEditor state={editorState} {adapter} {fields} {inputRegistry} {organizationScope} onclose={() => controller.hide()} onmutated={reload} />
{/if}
{#if loading}
  <span class="smrt-field-policy-gear-provider__loading" aria-live="polite" data-smrt-component="FieldPolicyGearProvider">{uiText(L["fields.field_policy_gear_provider.copy_1"])}</span>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-field-policy-gear-provider__loading {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

@layer smrt.theme {
  .smrt-field-policy-gear-provider__error {
    color: var(--smrt-color-error);
  }
}

</style>
