<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { cookbookStore } from '../cookbook/store.svelte.ts';

/**
 * The Specs tab: the visitor's own product requirements, beyond what the
 * chosen features cover. Saved in the cookbook (`specs`) and carried into the
 * build prompt, so each keystroke goes straight through `setSpecs`.
 */
const LIMIT = 20000;
// The store trims trailing whitespace, so the textarea keeps its own draft:
// a typed space or new line at the end must not vanish mid-typing. Outside
// changes (an import, an assistant append) replace the draft.
let value = $state(cookbookStore.specs ?? '');
$effect(() => {
  const saved = cookbookStore.specs ?? '';
  if (saved !== value.trimEnd()) value = saved;
});
const count = $derived(Array.from(value).length);
</script>

<section class="smrt-specs-panel__root" aria-labelledby="planner-specs-heading" data-smrt-component="SpecsPanel">
  <h2 id="planner-specs-heading">{i18n.t(M["planner.copy.specs_e1f443"])}</h2>
  <p id="planner-specs-help" class="smrt-specs-panel__help" data-smrt-part="description">
    {i18n.t(M["planner.copy.what_your_app_must_also_do_beyond_its_features_unique_r_71eb64"])}
  </p>
  <textarea
    id="planner-specs-input"
    aria-labelledby="planner-specs-heading"
    {value}
    maxlength={LIMIT}
    rows="14"
    aria-describedby="planner-specs-help planner-specs-count"
    placeholder={i18n.t(M["planner.copy.examples_customers_can_only_book_a_class_if_their_waive_9b0bcd"])}
    oninput={(event) => {
      value = event.currentTarget.value;
      cookbookStore.setSpecs(value);
    }}
  ></textarea>
  <p id="planner-specs-count" class="smrt-specs-panel__count" data-smrt-part="count">{count.toLocaleString(i18n.locale)} / {LIMIT.toLocaleString(i18n.locale)}</p>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-specs-panel__root {
    min-inline-size: 0;
    display: grid;
    gap: var(--smrt-spacing-3);
    max-inline-size: 48rem;
  }
  h2, .smrt-specs-panel__help, .smrt-specs-panel__count {
    margin: 0;
  }
  textarea {
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 16rem;
    padding: var(--smrt-spacing-3);
    resize: vertical;
  }
  .smrt-specs-panel__count {
    justify-self: end;
  }
}

@layer smrt.theme {
  .smrt-specs-panel__help {
    color: var(--smrt-color-on-surface-variant);
  }
  textarea {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-radius-large, 0.75rem);
    background: var(--smrt-surface-control);
    color: var(--smrt-color-on-surface);
    font: inherit;
    line-height: 1.5;
  }
  textarea:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  textarea::placeholder {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-specs-panel__count {
    color: var(--smrt-color-on-surface-variant);
    font-size: 0.875rem;
  }
}

</style>
