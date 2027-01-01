<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import { M } from '../i18n/strings.webmcp-ui.js';
import { useApplicationData } from './application-data.svelte.js';

const data = useApplicationData();
const titleId = $props.id();
const { t } = useI18n();
let snapshot = $state.raw<ReturnType<typeof data.diagnostics>>();
let active = $state(false);

function refresh() {
  if (!active) return;
  try {
    snapshot = data.diagnostics();
  } catch {
    snapshot = undefined;
  }
}

onMount(() => {
  active = true;
  const unsubscribe = data.onDispose(() => {
    active = false;
    snapshot = undefined;
  });
  refresh();
  return unsubscribe;
});
</script>

{#snippet field(label: string, value: string | number | undefined)}
  {#if value !== undefined}
    <dt>{t(label)}</dt>
    <dd>{value}</dd>
  {/if}
{/snippet}

<section data-smrt-component="ApplicationDataInspection" aria-labelledby={titleId}>
  <h2 id={titleId}>{t(M['ui.application_data_inspection.title'])}</h2>
  <Button variant="secondary" disabled={!active} onclick={refresh}>
    {t(M['ui.application_data_inspection.refresh'])}
  </Button>
  <p role="status">
    {#if snapshot}
      {t(M['ui.application_data_inspection.total'], {
        shown: snapshot.views.length,
        total: snapshot.total,
      })}
    {:else}
      {t(M['ui.application_data_inspection.unavailable'])}
    {/if}
  </p>
  {#if snapshot}
    {#each snapshot.views as view}
      <h3>{view.name}</h3>
      <dl>
        {@render field(M['ui.application_data_inspection.dependencies'], view.dependencies.join(', '))}
        {@render field(M['ui.application_data_inspection.policy'], view.policy)}
        {@render field(M['ui.application_data_inspection.status'], view.status)}
        {@render field(M['ui.application_data_inspection.subscribers'], view.subscribers)}
        {@render field(M['ui.application_data_inspection.inFlight'], t(view.inFlight
          ? M['ui.application_data_inspection.yes']
          : M['ui.application_data_inspection.no']))}
        {@render field(M['ui.application_data_inspection.updatedAt'], view.updatedAt)}
        {@render field(M['ui.application_data_inspection.ageMs'], view.ageMs)}
        {@render field(M['ui.application_data_inspection.source'], view.source)}
        {@render field(M['ui.application_data_inspection.reason'], view.reason)}
        {@render field(M['ui.application_data_inspection.hits'], view.hits)}
        {@render field(M['ui.application_data_inspection.misses'], view.misses)}
        {@render field(M['ui.application_data_inspection.failure'], view.failure)}
        {@render field(M['ui.application_data_inspection.lastRefreshAt'], view.lastRefreshAt)}
      </dl>
    {/each}
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  section {
    overflow-wrap: anywhere;
  }

  dl {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    gap: var(--smrt-spacing-sm, 0.5rem);
  }

  dd {
    margin: 0;
  }
}
</style>
