<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import type { ComponentProps } from 'svelte';
import LanguageFillPanel from './LanguageFillPanel.svelte';

let {
  snapshot,
  panel,
}: { snapshot: I18nSnapshot; panel: ComponentProps<typeof LanguageFillPanel> } =
  $props();
export function updatePanel(
  patch: Partial<ComponentProps<typeof LanguageFillPanel>>,
) {
  panel = { ...panel, ...patch };
}
export function updateSnapshot(next: I18nSnapshot) {
  snapshot = next;
}
const store = setI18nContext(createI18nContext());
$effect(() => {
  store.snapshot = snapshot;
});
</script>
<LanguageFillPanel {...panel} />
