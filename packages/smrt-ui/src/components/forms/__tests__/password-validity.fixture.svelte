<script lang="ts">
import { untrack } from 'svelte';
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '../../../i18n/context.svelte.js';
import PasswordInput from '../PasswordInput.svelte';

let {
  snapshot,
  mismatchMessage,
  required,
}: {
  snapshot: I18nSnapshot;
  mismatchMessage?: string;
  required?: boolean;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
</script>

<form aria-label="Password validity">
  <PasswordInput name="password" confirm minlength={8} {mismatchMessage} {required} />
</form>
