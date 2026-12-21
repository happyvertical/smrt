<script lang="ts">
  import { I18nStore, setI18nContext, useI18n } from '@happyvertical/smrt-ui/i18n';
  import type { Snippet } from 'svelte';
  import { M } from './i18n/cookbook.js';

  let { children }: { children: Snippet } = $props();

  // The published inbox describes its picker as taking "documents, images,
  // email, or audio". Documents here are PDFs only, so inside this scope that
  // one line says so; every other string resolves through the app's catalog.
  const parent = useI18n();
  const scoped = new I18nStore(undefined, parent);
  scoped.t = (key, vars) =>
    parent.t(key === 'ingestion.filesHelp' ? M['cookbook.intake.pick_help'] : key, vars);
  setI18nContext(scoped);
</script>

{@render children()}
