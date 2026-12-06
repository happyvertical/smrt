<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, untrack } from 'svelte';

let { store, route: Route, viewProps = {} }: {
  store: I18nStore;
  route: Component<Record<string, unknown>>;
  viewProps?: Record<string, unknown>;
} = $props();

setI18nContext(untrack(() => store));
</script>

<Route {...viewProps} />
