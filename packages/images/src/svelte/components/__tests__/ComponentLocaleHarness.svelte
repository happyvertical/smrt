<script lang="ts" generics="Props extends Record<string, unknown>">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type Component, untrack } from 'svelte';

let {
  component: View,
  props,
  snapshot,
}: {
  component: Component<Props>;
  props: Props;
  snapshot: I18nSnapshot;
} = $props();

const context = setI18nContext(createI18nContext(untrack(() => snapshot)));

export function switchSnapshot(next: I18nSnapshot) {
  context.snapshot = next;
}
</script>

<View {...props} />
