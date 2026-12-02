<script lang="ts">
import { getFieldPolicyContext } from '../context.svelte.js';
import { M } from '../i18n.js';
/**
 * FormHelp — a `?` affordance assembling the object description + per-field
 * glossary from the manifest (org-overridden text where present).
 *
 * Renders a button toggling a details/summary panel listing every visible
 * field's label and help text — matching PolicyField visibility, so
 * advanced-tier entries only appear while the provider mode is `advanced` —
 * plus the object description if provided. The data comes entirely from the
 * resolved policy — no separate fetch needed.
 *
 * Must be used inside a FieldPolicyProvider — deliberately, via the throwing
 * accessor. The panel's payload IS the resolved glossary, so with no provider
 * there is nothing to assemble and a `?` affordance that opens onto "No field
 * help available." would hide the mistake instead of reporting it. This matches
 * the other provider-only compositions (`ModeSwitch`, `AdvancedFields`);
 * `PolicyField` degrades instead only because it has caller-owned children to
 * render verbatim.
 *
 * To put form help in a page header, extend the SAME provider over the header —
 * it renders no markup of its own. Do not add a second one: each provider owns
 * its own mode store and shadows the outer for its subtree, so a `FormHelp`
 * above a nested provider stops tracking the `ModeSwitch` inside it (#2272).
 *
 * Inside `ObjectForm`, which builds its own provider, use its `actions` snippet
 * — it renders within that provider, so the glossary resolves. There is no
 * header seam, so it lands below the fields; tracked in #2289.
 */
import { useI18n } from '../i18n-context.js';
import { fieldPolicyHelp, fieldPolicyLabel } from '../interface-text.js';

export interface Props {
  /**
   * Object-level description (e.g. the SmrtObject class `description`). When
   * provided, it appears at the top of the help panel.
   */
  objectDescription?: string;
  /** Label for the toggle button. */
  label?: string;
  /** Additional class. */
  class?: string;
}

let { objectDescription, label, class: className = '' }: Props = $props();

const { t } = useI18n();
const context = getFieldPolicyContext();

// Build the glossary: one entry per field that has help text AND is visible
// in the current mode (advanced-tier entries disappear in basic mode,
// matching PolicyField visibility), ordered by the resolved `order` when
// available, then by insertion order.
const glossary = $derived.by(() => {
  const entries: Array<{
    label: string;
    help: string;
    order: number;
  }> = [];

  const mode = context.mode.current;
  for (const field of Object.values(context.policy.fields)) {
    if (field.visibility === 'hidden') continue;
    if (field.visibility === 'advanced' && mode !== 'advanced') continue;
    const labelText =
      fieldPolicyLabel(field, t, field.fieldName) ?? field.fieldName;
    const helpText = fieldPolicyHelp(field, t);
    if (helpText) {
      entries.push({
        label: labelText,
        help: helpText,
        order: field.order ?? Number.MAX_SAFE_INTEGER,
      });
    }
  }

  // Stable sort by resolved order
  entries.sort((a, b) => a.order - b.order);
  return entries;
});
</script>

<details class="smrt-form-help__root {className}" data-smrt-component="FormHelp">
  <summary class="smrt-form-help__toggle" data-smrt-part="trigger">
    <span class="smrt-form-help__icon" data-smrt-part="icon" aria-hidden="true">?</span>
    <span class="smrt-form-help__label" data-smrt-part="label">{label ?? t(M['fields.help.label'])}</span>
  </summary>
  <div class="smrt-form-help__panel" data-smrt-part="panel">
    {#if objectDescription}
      <p class="smrt-form-help__description" data-smrt-part="meta">{objectDescription}</p>
    {/if}
    {#if glossary.length > 0}
      <dl class="smrt-form-help__glossary" data-smrt-part="list">
        {#each glossary as entry}
          <dt class="smrt-form-help__term" data-smrt-part="label">{entry.label}</dt>
          <dd class="smrt-form-help__definition" data-smrt-part="value">{entry.help}</dd>
        {/each}
      </dl>
    {:else}
      <p class="smrt-form-help__empty" data-smrt-part="empty">{t(M['fields.help.empty'])}</p>
    {/if}
  </div>
</details>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-form-help__root {
    display: inline-block;
  }
  .smrt-form-help__toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--smrt-spacing-1, 0.25rem);
    cursor: pointer;
    list-style: none;
  }
  .smrt-form-help__toggle::-webkit-details-marker {
    display: none;
  }
  .smrt-form-help__icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.25em;
    height: 1.25em;
  }
  .smrt-form-help__panel {
    padding: var(--smrt-spacing-3, 0.75rem) 0;
  }
  .smrt-form-help__description {
    margin: 0 0 var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-form-help__glossary {
    margin: 0;
    display: grid;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-form-help__definition {
    margin: 0 0 var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-form-help__toggle {
    font: var(--smrt-typography-label-medium-font, inherit);
    color: var(--smrt-color-on-surface-variant, currentColor);
  }
  .smrt-form-help__toggle:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
    border-radius: var(--smrt-radius-sm);
  }
  .smrt-form-help__icon {
    border-radius: 50%;
    border: 1px solid currentColor;
    font: var(--smrt-typography-label-small-font, inherit);
    line-height: 1;
  }
  .smrt-form-help__panel {
    color: var(--smrt-color-on-surface, currentColor);
  }
  .smrt-form-help__description {
    font: var(--smrt-typography-body-medium-font, inherit);
  }
  .smrt-form-help__term {
    font: var(--smrt-typography-label-medium-font, inherit);
    font-weight: 600;
  }
  .smrt-form-help__definition {
    font: var(--smrt-typography-body-small-font, inherit);
    color: var(--smrt-color-on-surface-variant, currentColor);
  }
  .smrt-form-help__empty {
    font: var(--smrt-typography-body-small-font, inherit);
    color: var(--smrt-color-on-surface-variant, currentColor);
  }
}

</style>
