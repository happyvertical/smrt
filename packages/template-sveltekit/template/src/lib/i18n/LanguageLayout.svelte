<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type Snippet, untrack } from 'svelte';
import { registerLocaleTool } from '#lib/i18n/locale-tool.js';
import { goto } from '$app/navigation';

let {
  snapshot,
  direction,
  children,
}: { snapshot: I18nSnapshot; direction: 'ltr' | 'rtl'; children: Snippet } =
  $props();
// The cookbook shell itself reads translations before its nested AppShell Provider.
// Locale-only context avoids a second app-state/WebMCP Provider.
const i18n = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  i18n.snapshot = snapshot;
});
$effect(() => {
  document.documentElement.lang = snapshot.locale;
  document.documentElement.dir = direction;
});
$effect(() =>
  registerLocaleTool((location) => goto(location, { refreshAll: true })),
);
</script>

{@render children()}
