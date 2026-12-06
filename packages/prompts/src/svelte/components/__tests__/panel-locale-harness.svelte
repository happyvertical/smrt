<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import type { PromptSettingsView } from '../../types.js';
import PromptSettingsPanel from '../PromptSettingsPanel.svelte';

let { store, prompts }: { store: I18nStore; prompts: PromptSettingsView[] } =
  $props();
setI18nContext(untrack(() => store));
</script>
<PromptSettingsPanel {prompts} />
