<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { ComponentProps } from 'svelte';
import RelatedRecords from '../../lib/components/RelatedRecords.svelte';

let {
  store,
  ...viewProps
}: ComponentProps<typeof RelatedRecords> & {
  store: I18nStore;
} = $props();
setI18nContext(store);
</script>

<RelatedRecords {...viewProps} />
