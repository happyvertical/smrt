<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import InferenceProviderSettings from '../InferenceProviderSettings.svelte';
import type { InferenceProviderHost } from '../types.js';

const {
  host,
  snapshot,
}: { host: InferenceProviderHost; snapshot: I18nSnapshot } = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
</script>
<InferenceProviderSettings {host} />
