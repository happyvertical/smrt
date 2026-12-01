<script lang="ts">
import { untrack } from 'svelte';
import type { LanguageSettingsInventory } from '../../settings-types.js';
import LanguageSettingsPanel from '../LanguageSettingsPanel.svelte';

let {
  initial,
  onsave,
  onreset,
  onreview,
}: {
  initial: LanguageSettingsInventory;
  onsave: (key: string, locale: string, template: string) => void;
  onreset: (key: string, locale: string) => void;
  onreview: (key: string, locale: string) => void;
} = $props();
let locale = $state('es');
let inventory = $state(untrack(() => initial));
/** Simulate a delayed host load updating rows without replacing preferences. */
export function loadRows(rows: LanguageSettingsInventory['rows']): void {
  inventory.rows = rows;
}
</script>
<LanguageSettingsPanel {inventory} {locale} onlocalechange={next => locale = next} {onsave} {onreset} {onreview} onpreferences={() => {}} />
