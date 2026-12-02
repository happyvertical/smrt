<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import Form from '../Form.svelte';

let { snapshot }: { snapshot: I18nSnapshot } = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
</script>
<Form showModeToggle><input name="retained" aria-label="Retained caller value" value="Caller value" /></Form>
