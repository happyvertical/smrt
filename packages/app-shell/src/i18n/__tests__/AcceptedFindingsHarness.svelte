<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { Component } from 'svelte';

let {
  store,
  component: View,
  viewProps,
}: {
  store: I18nStore;
  component: Component<Record<string, unknown>>;
  viewProps: Record<string, unknown>;
} = $props();
setI18nContext(store);
</script>
<View {...viewProps} />
