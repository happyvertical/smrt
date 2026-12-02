<script lang="ts">
import type { ComponentProps } from 'svelte';
import type { LanguageSettingsInventory } from '../../settings-types.js';
import LanguageFillPanel from '../components/LanguageFillPanel.svelte';
import LanguageSettingsPanel from '../LanguageSettingsPanel.svelte';

let {
  inventory,
  panel,
}: {
  inventory: LanguageSettingsInventory;
  panel: Omit<
    ComponentProps<typeof LanguageFillPanel>,
    'locale' | 'keys' | 'search' | 'packageName'
  >;
} = $props();
</script>
<LanguageSettingsPanel {inventory} locale="fr" onlocalechange={() => {}} onsave={() => {}} onreset={() => {}} onreview={() => {}} onpreferences={() => {}}>
  {#snippet children(selection)}
    <LanguageFillPanel {...panel} locale="fr" search={selection.search} packageName={selection.packageName} />
  {/snippet}
</LanguageSettingsPanel>
