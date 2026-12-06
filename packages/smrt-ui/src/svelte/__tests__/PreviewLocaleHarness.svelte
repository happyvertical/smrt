<script lang="ts">
import { untrack } from 'svelte';
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '../../i18n/context.svelte.js';
import CapturePreview from '../playground/CapturePreview.svelte';
import DataTablePreview from '../playground/DataTablePreview.svelte';
import FeedbackPreview from '../playground/FeedbackPreview.svelte';
import InteractiveControlsPreview from '../playground/InteractiveControlsPreview.svelte';

let {
  mode,
  snapshot,
}: {
  mode: 'retained' | 'conformance' | 'interactive';
  snapshot: I18nSnapshot;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
</script>

{#if mode === 'retained'}
  <CapturePreview />
  <FeedbackPreview />
{:else if mode === 'conformance'}
  <DataTablePreview />
{:else}
  <InteractiveControlsPreview />
{/if}
