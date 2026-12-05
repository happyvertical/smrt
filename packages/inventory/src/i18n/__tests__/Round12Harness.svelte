<script lang="ts" generics="Props extends Record<string, unknown>">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type Component, untrack } from 'svelte';

const {
  panel: Panel,
  panelProps,
  snapshot,
}: {
  panel: Component<Props>;
  panelProps: Props;
  snapshot: I18nSnapshot;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));

export function switchLocale(next: I18nSnapshot) {
  store.snapshot = next;
}
</script>

<Panel {...panelProps} />
