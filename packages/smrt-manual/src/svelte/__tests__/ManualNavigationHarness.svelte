<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ManualNavigation from '../ManualNavigation.svelte';

const { snapshot, label }: { snapshot: I18nSnapshot; label?: string } =
  $props();
setI18nContext(createI18nContext(untrack(() => snapshot)));
</script>

<ManualNavigation chapters={[]} {label} />
