<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const localeStore = useUIText();
const { t: uiText } = localeStore;

import { Button } from '@happyvertical/smrt-ui/ui';
import { getFieldPolicyGearContext } from '../gear-context.svelte.js';

let {
  label: labelProp,
  class: className = '',
}: { label?: string; class?: string } = $props();

const label = $derived(
  labelProp ?? uiText(L['fields.field_policy_gear_button.dynamic_1']),
);
const gear = getFieldPolicyGearContext();
</script>

{#if gear.canEdit}
  <Button type="button" variant="ghost" class={className} aria-haspopup="dialog" aria-label={gear.pendingSuggestionCount > 0 ? uiText(L[gear.pendingSuggestionCount === 1 ? "fields.policy.gear_one" : "fields.policy.gear_other"], { label, count: localeStore.number(gear.pendingSuggestionCount) }) : label} onclick={() => gear.show()}>
    <span aria-hidden="true">⚙</span>
    <span>{label}</span>
    {#if gear.pendingSuggestionCount > 0}
      <span class="smrt-field-policy-gear-button__badge" data-smrt-part="count" aria-hidden="true">{localeStore.number(gear.pendingSuggestionCount)}</span>
    {/if}
  </Button>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-field-policy-gear-button__badge {
    min-inline-size: 1.25rem;
    padding-inline: 0.25rem;
  }
}

@layer smrt.theme {
  .smrt-field-policy-gear-button__badge {
    border-radius: 999px;
    background: var(--smrt-color-secondary-container);
    text-align: center;
  }
}

</style>
