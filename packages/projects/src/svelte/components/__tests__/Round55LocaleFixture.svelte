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

const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
let currentProps = $state.raw<Props>(untrack(() => props));

export function switchSnapshot(next: I18nSnapshot) {
  store.snapshot = next;
}

export function updateProps(next: Props) {
  currentProps = next;
}
</script>

<View {...currentProps} />
