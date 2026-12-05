<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import {
  emitControlChange,
  highlightControl,
  revealControl,
} from './control-dom.js';
import type { ControlInteractionOptions } from './control-interaction.js';
import {
  recordControlUserEdit,
  tryGetControlInteractionContext,
} from './control-interaction-context.js';
import { validatesStringArray } from './control-value-validation.js';
import { useControlRegistration } from './use-control-registration.svelte.js';
export interface Props {
  /** The array of tag strings currently in the input. */
  values?: string[];
  /** Label displayed above the tags input. */
  label: string;
  /** Form field name for the hidden tag inputs. */
  name?: string;
  /** Placeholder text for the input field. */
  placeholder?: string;
  /** Blocks adding or removing tags. */
  disabled?: boolean;
  /** Maximum number of tags allowed in the input. */
  maxTags?: number;
  /** Allows the same tag value to be added multiple times. */
  allowDuplicates?: boolean;
  /** Registers this control for agent interaction; omit or pass false to exclude. */
  interaction?: ControlInteractionOptions | false;
  /** Fired when the tag array is modified. */
  onvalueschange?: (values: string[]) => void;
  /** Additional CSS class names. */
  class?: string;
}
let {
  values = $bindable([]),
  label,
  name,
  placeholder: providedPlaceholder,
  disabled = false,
  maxTags,
  allowDuplicates = false,
  interaction,
  onvalueschange,
  class: className = '',
}: Props = $props();

const placeholder = $derived(
  providedPlaceholder ?? t('ui.tags_input.placeholder'),
);

const instanceId = $props.id();
const inputId = `smrt-tags-${instanceId}`;
const interactionContext = tryGetControlInteractionContext();
let rootEl = $state<HTMLDivElement | null>(null);
let inputEl = $state<HTMLInputElement | null>(null);
let draft = $state('');
const controlId = $derived(
  interaction === false ? undefined : (interaction?.id ?? name ?? inputId),
);
function commit(raw: string) {
  const tag = raw.trim();
  if (
    !tag ||
    disabled ||
    (maxTags !== undefined && values.length >= maxTags) ||
    (!allowDuplicates && values.includes(tag))
  )
    return;
  values = [...values, tag];
  draft = '';
  onvalueschange?.(values);
  recordControlUserEdit(
    interactionContext,
    controlId,
    interaction === false ? undefined : interaction?.subject,
  );
  if (rootEl) emitControlChange(rootEl);
}
function remove(index: number) {
  if (index < 0 || index >= values.length) return;
  values = values.filter((_, candidate) => candidate !== index);
  onvalueschange?.(values);
  recordControlUserEdit(
    interactionContext,
    controlId,
    interaction === false ? undefined : interaction?.subject,
  );
  if (rootEl) emitControlChange(rootEl);
}
function setValues(next: unknown) {
  if (!Array.isArray(next)) return;
  const normalized = next
    .map(String)
    .filter((tag, index, all) => allowDuplicates || all.indexOf(tag) === index);
  values = maxTags === undefined ? normalized : normalized.slice(0, maxTags);
  onvalueschange?.(values);
}
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault();
    commit(draft);
  } else if (event.key === 'Backspace' && !draft && values.length)
    remove(values.length - 1);
}
useControlRegistration(() => {
  const root = rootEl;
  const input = inputEl;
  if (!root || !input || interaction === false) return false;
  return {
    controlId,
    subject: interaction?.subject,
    metadata: {
      kind: 'tags-input',
      label,
      description: interaction?.description,
      sensitivity: interaction?.sensitivity ?? 'public',
      readable: interaction?.readable,
      writable: interaction?.writable,
    },
    getValue: () => [...values],
    setValue: setValues,
    clear: () => {
      setValues([]);
      return true;
    },
    focus: () => input.focus(),
    reveal: () => revealControl(root),
    highlight: (durationMs) => highlightControl(root, durationMs),
    validateValue: (next) =>
      validatesStringArray(next, maxTags, allowDuplicates),
    getState: () => ({ disabled: input.matches(':disabled') }),
  };
});
</script>
<div class="smrt-tags-input__root {className}" data-smrt-component="TagsInput"><label for={inputId}>{label}</label><div bind:this={rootEl} class="smrt-tags-input__tags" data-smrt-part="list" data-smrt-control={controlId} data-smrt-form={interactionContext?.formId}
  data-smrt-subject-type={interaction === false ? undefined : interaction?.subject?.type}
  data-smrt-subject-id={interaction === false ? undefined : interaction?.subject?.id}>
  {#each values as tag, index}<span class="smrt-tags-input__tag" data-smrt-part="item">{tag}<button type="button" disabled={disabled} aria-label={t('ui.tags_input.remove', {tag})} onclick={() => remove(index)}>×</button><input type="hidden" name={name ? `${name}[]` : undefined} value={tag} /></span>{/each}
  <input bind:this={inputEl} id={inputId} {placeholder} {disabled} bind:value={draft} onkeydown={handleKeydown} onblur={() => commit(draft)} />
</div></div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-tags-input__root {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-tags-input__tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-1);
    min-height: 2.5rem;
    padding: var(--smrt-spacing-1);
  }
  .smrt-tags-input__tag {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-tags-input__tag button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  /* Phones and touch screens: the × is a 44px target (the tag grows with it). */
  @media (max-width: 48rem), (pointer: coarse) {
    .smrt-tags-input__tag {
      padding-inline-end: 0;
    }
    .smrt-tags-input__tag button {
      min-inline-size: 2.75rem;
      min-block-size: 2.75rem;
    }
  }
  .smrt-tags-input__tags > input {
    flex: 1;
    min-width: 8rem;
  }
}

@layer smrt.theme {
  .smrt-tags-input__root {
    color: var(--smrt-color-on-surface);
  }
  label {
    font: var(--smrt-typography-label-large-font);
  }
  .smrt-tags-input__tags {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
  }
  .smrt-tags-input__tag {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-tags-input__tag button {
    border: 0;
    background: transparent;
    color: inherit;
  }
  /* Phones and touch screens: the × is a 44px target (the tag grows with it). */
  @media (max-width: 48rem), (pointer: coarse) {
    .smrt-tags-input__tag button {
      font-size: 1.25rem;
    }
  }
  .smrt-tags-input__tag button:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
    border-radius: var(--smrt-radius-full);
  }
  .smrt-tags-input__tags > input {
    border: 0;
    outline: 0;
    background: transparent;
    color: inherit;
  }
  :global(.smrt-tags-input__tags[data-smrt-highlighted='true']) {
    outline: 3px solid var(--smrt-color-tertiary);
    outline-offset: 4px;
  }
}

</style>
