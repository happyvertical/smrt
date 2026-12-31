<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../i18n/surface.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type { MaterializedReportDrilldownPresentation } from '@happyvertical/smrt-reports';
import { formatWidgetValue } from '@happyvertical/smrt-ui/charts/format';
import { DataTable, type DataTableColumn } from '@happyvertical/smrt-ui/data';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Badge, Card } from '@happyvertical/smrt-ui/ui';
import { parseMaterializedReportDrilldown } from '#lib/materialized-report-drilldown.js';

interface ContributorRow {
  id: string;
  source: string;
  identity: string;
  date: string;
  party: string;
  value: string;
  taxable: string;
  tax: string;
}

interface Props {
  details: unknown;
  locale?: string;
}

let { details, locale }: Props = $props();
const activeLocale = $derived(locale ?? shellI18n.locale);
let presentation = $derived(parseMaterializedReportDrilldown(details));

const columns: DataTableColumn<ContributorRow>[] = $derived([
  {
    id: 'source',
    label: shellT(
      ShellM['template_sveltekit.materialized_report_drilldown.source'],
    ),
    accessor: 'source',
    responsive: { keepVisible: true },
  },
  {
    id: 'identity',
    label: shellT(
      ShellM[
        'template_sveltekit.materialized_report_drilldown.document_or_source'
      ],
    ),
    accessor: 'identity',
    responsive: { keepVisible: true },
  },
  {
    id: 'date',
    label: shellT(
      ShellM['template_sveltekit.materialized_report_drilldown.date'],
    ),
    accessor: 'date',
  },
  {
    id: 'party',
    label: shellT(
      ShellM['template_sveltekit.materialized_report_drilldown.party'],
    ),
    accessor: 'party',
  },
  {
    id: 'value',
    label: shellT(
      ShellM[
        'template_sveltekit.materialized_report_drilldown.selected_measure'
      ],
    ),
    accessor: 'value',
    align: 'right',
  },
  {
    id: 'taxable',
    label: shellT(
      ShellM['template_sveltekit.materialized_report_drilldown.taxable'],
    ),
    accessor: 'taxable',
    align: 'right',
  },
  {
    id: 'tax',
    label: shellT(
      ShellM['template_sveltekit.materialized_report_drilldown.tax'],
    ),
    accessor: 'tax',
    align: 'right',
  },
]);

function currency(value: number | null | undefined, code: string): string {
  return value === null || value === undefined
    ? '–'
    : formatWidgetValue(value, {
        format: 'money',
        currency: code,
        locale: activeLocale,
      });
}

function calendarDate(value: string | null | undefined): string {
  if (!value) return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '–'
    : new Intl.DateTimeFormat(activeLocale, {
        dateStyle: 'medium',
        timeZone: 'UTC',
      }).format(date);
}

function rows(
  value: MaterializedReportDrilldownPresentation,
): ContributorRow[] {
  return value.contributors.map((contributor) => ({
    id: contributor.id,
    source: contributor.source,
    identity: contributor.identity,
    date: calendarDate(contributor.date),
    party: contributor.party || '–',
    value: currency(contributor.values.valueMinor, value.currency),
    taxable: currency(contributor.values.taxableMinor, value.currency),
    tax: currency(contributor.values.taxMinor, value.currency),
  }));
}
function measureLabel(value: { label: string; labelKey?: string }): string {
  if (!value.labelKey) return value.label;
  const text = shellT(value.labelKey);
  return text === value.labelKey ? value.label : text;
}
function warningMessage(value: {
  message: string;
  messageKey?: string;
  messageVariables?: Record<string, unknown>;
}): string {
  if (!value.messageKey) return value.message;
  const text = shellT(value.messageKey, value.messageVariables);
  return text === value.messageKey ? value.message : text;
}
</script>

<section class="drilldown" aria-label={shellT(ShellM["template_sveltekit.materialized_report_drilldown.report_drilldown"])} data-smrt-component="MaterializedReportDrilldown">
  {#if presentation}
    <Card>
      <div class="heading">
        <div>
          <h2>{shellT(ShellM["template_sveltekit.materialized_report_drilldown.report_drilldown"])}</h2>
          <p>{shellT(ShellM["template_sveltekit.materialized_report_drilldown.selected_measure_with_colon"])} <strong>{measureLabel(presentation.selectedMeasure)}</strong></p>
        </div>
        <Badge variant={presentation.complete ? 'success' : 'warning'}>
          {presentation.complete ? shellT(ShellM["template_sveltekit.materialized_report_drilldown.complete"]) : shellT(ShellM["template_sveltekit.materialized_report_drilldown.needs_attention"])}
        </Badge>
      </div>

      {#each presentation.warnings as warning (warning.code)}
        <Alert variant={warning.kind === 'drift' ? 'warning' : 'info'} title={warning.kind === 'drift' ? shellT(ShellM["template_sveltekit.materialized_report_drilldown.source_data_changed"]) : shellT(ShellM["template_sveltekit.materialized_report_drilldown.detail_is_incomplete"])}>
          {warningMessage(warning)}
        </Alert>
      {/each}

      {#if !presentation.complete && presentation.warnings.length === 0}
        <Alert variant="warning" title={shellT(ShellM["template_sveltekit.materialized_report_drilldown.detail_is_incomplete"])}>
          {shellT(ShellM["template_sveltekit.materialized_report_drilldown.this_report_cannot_establish_the_selected_amount_exactly"])}
        </Alert>
      {/if}

      <DataTable
        data={rows(presentation)}
        {columns}
        rowKey="id"
        caption={shellT(ShellM['template_sveltekit.drilldown.caption'])}
        responsiveMode="hide-columns"
      />
    </Card>
  {:else}
    <Alert variant="error" title={shellT(ShellM["template_sveltekit.materialized_report_drilldown.report_drilldown_unavailable"])}>
      {shellT(ShellM["template_sveltekit.materialized_report_drilldown.this_report_returned_a_detail_that_this_application_cannot_display_safely"])}
    </Alert>
  {/if}
</section>

<style>
  @layer smrt.theme {
    .drilldown {
      width: min(100%, 72rem);
      margin-inline: auto;
    }

    .heading {
      display: flex;
      align-items: start;
      justify-content: space-between;
      gap: var(--smrt-spacing-4);
      margin-bottom: var(--smrt-spacing-5);
    }

    h2,
    p {
      margin: 0;
    }

    h2 {
      font: var(--smrt-typography-title-medium-font);
    }

    p {
      margin-top: var(--smrt-spacing-1);
      color: var(--smrt-color-on-surface-variant);
    }

    :global(.smrt-alert__root) {
      margin-block: var(--smrt-spacing-3);
    }
  }
</style>
