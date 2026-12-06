<script lang="ts">
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, untrack } from 'svelte';

const {
  panel: Panel,
  panelProps = {},
  snapshot,
}: {
  panel: Component<any>;
  panelProps?: Record<string, unknown>;
  snapshot: I18nSnapshot;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
export function switchLocale(next: I18nSnapshot): void {
  store.snapshot = next;
}
</script>
<Panel {...panelProps} />
