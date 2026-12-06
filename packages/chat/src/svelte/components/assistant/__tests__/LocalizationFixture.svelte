<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type Component, untrack } from 'svelte';

let {
  view: View,
  viewProps = {},
  snapshot,
  onstore,
}: {
  view: Component<any>;
  viewProps?: Record<string, unknown>;
  snapshot: I18nSnapshot;
  onstore?: (store: ReturnType<typeof createI18nContext>) => void;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
untrack(() => onstore?.(store));
</script>
<View {...viewProps} />
