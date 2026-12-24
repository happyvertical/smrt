<script lang="ts">
  import { I18nStore, setI18nContext, useI18n } from '@happyvertical/smrt-ui/i18n';
  import type { Snippet } from 'svelte';
  import { M } from './i18n/cookbook.js';

  let { children }: { children: Snippet } = $props();

  // The published review is worded for a team's intake queue. Here it is one
  // owner reading a file, so inside this scope its labels are plain; every
  // other string resolves through the app's catalog.
  const parent = useI18n();
  const plain: Record<string, string> = {
    'ingestion.review': M['cookbook.intake.document'],
    'ingestion.unresolved': M['cookbook.intake.state_unresolved'],
    'ingestion.failed': M['cookbook.intake.state_failed'],
    'ingestion.resolved': M['cookbook.intake.state_closed'],
    'ingestion.evidence': M['cookbook.intake.original'],
    'ingestion.extracted': M['cookbook.intake.text'],
    'ingestion.resolveNoAction': M['cookbook.intake.close'],
    'ingestion.resolveReason': M['cookbook.intake.close_note'],
  };
  const scoped = new I18nStore(undefined, parent);
  // There are never saved reviews here, so that line has nothing to say.
  scoped.t = (key, vars) =>
    key === 'ingestion.noReviews' ? '' : parent.t(plain[key] ?? key, vars);
  setI18nContext(scoped);
</script>

{@render children()}
