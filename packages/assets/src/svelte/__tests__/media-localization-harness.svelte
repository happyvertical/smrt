<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import type { Component } from 'svelte';

let {
  component: View,
  props = {},
  snapshot,
}: {
  component: Component<any>;
  props?: Record<string, unknown>;
  snapshot: I18nSnapshot;
} = $props();
const store = setI18nContext(createI18nContext(snapshot));
export function switchSnapshot(next: I18nSnapshot) {
  store.snapshot = next;
}
</script>
<View {...props} />
