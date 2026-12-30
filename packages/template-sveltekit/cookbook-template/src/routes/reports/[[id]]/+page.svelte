<script lang="ts">
import { nativeReports } from 'virtual:smrt-cookbook-native-reports';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Component } from 'svelte';
import { M } from '../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data }: PageProps = $props();
const reports = nativeReports as null | {
  RuntimeReportsRoute: Component<Record<string, unknown>>;
  RuntimeReportDetailRoute: Component<Record<string, unknown>>;
  createRuntimeReportsHttpClient(): Record<string, unknown>;
};
const client = reports
  ? {
      ...reports.createRuntimeReportsHttpClient(),
      async run(reportId: string) {
        const result = await fetch(data.runPath, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reportId }),
        });
        if (!result.ok) throw new Error(t(M['cookbook.native.report_error']));
        return result.json();
      },
    }
  : null;
</script>

{#if reports && client}
  {#if data.reportId}
    <reports.RuntimeReportDetailRoute id={data.reportId} {client} />
  {:else}
    <reports.RuntimeReportsRoute {client} reportHref={(id: string) => `/reports/${encodeURIComponent(id)}`} />
  {/if}
{/if}
