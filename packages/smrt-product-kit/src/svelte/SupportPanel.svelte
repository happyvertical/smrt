<script lang="ts">
import type { SupportCategory } from '@happyvertical/smrt-support-contract';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n/messages.js';
import { createSupportApi, type SupportApi } from './api.js';
import MyRequests from './MyRequests.svelte';
import ReportProblem, {
  type Props as ReportProblemProps,
} from './ReportProblem.svelte';

export interface Props {
  api?: SupportApi;
  basePath?: string;
  heading?: string;
  /** Pass the host dialog visibility when its contents stay mounted. */
  open?: boolean;
  report?: Pick<
    ReportProblemProps,
    | 'categories'
    | 'defaultCategory'
    | 'clientInfo'
    | 'diagnosticsExtra'
    | 'onsubmitted'
  >;
  timeZone?: string;
}

const panelCategories = [
  'bug',
  'feature_request',
] as const satisfies readonly SupportCategory[];
let { api, basePath, heading, open = true, report, timeZone }: Props = $props();
const supportApi = $derived(api ?? createSupportApi({ basePath }));
const { t } = useI18n();
const title = $derived(heading ?? t(M['product_kit.my_requests.support']));
const reportTitle = $derived(
  t(M['product_kit.report_problem.report_a_problem']),
);
const requestsTitle = $derived(t(M['product_kit.my_requests.my_requests']));
let view = $state<'report' | 'requests'>('report');
</script>

<section hidden={!open} aria-label={title} class="smrt-support-panel__root" data-smrt-component="SupportPanel">
  <header>
    <h2>{title}</h2>
    <div class="smrt-support-panel__switch" role="group" aria-label={title}>
      <button type="button" aria-pressed={view === 'report'} onclick={() => (view = 'report')}>
        {reportTitle}
      </button>
      <button type="button" aria-pressed={view === 'requests'} onclick={() => (view = 'requests')}>
        {requestsTitle}
      </button>
    </div>
  </header>
  <div hidden={view !== 'report'}>
    <ReportProblem categories={panelCategories} {...report} api={supportApi} active={open && view === 'report'} showHeading={false} />
  </div>
  {#if view === 'requests'}
    <MyRequests api={supportApi} {timeZone} active={open} showHeading={false} />
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-support-panel__root {
    display: grid;
    gap: 1.25rem;
    max-inline-size: 42rem;
    padding: clamp(1rem, 3vw, 2rem);
  }
  .smrt-support-panel__root[hidden] {
    display: none;
  }
  header, .smrt-support-panel__switch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }
  header {
    justify-content: space-between;
  }
  h2 {
    margin: 0;
  }
  .smrt-support-panel__root :global(button),
  .smrt-support-panel__root :global(select) {
    min-block-size: 2.75rem;
    padding: 0.4rem 0.75rem;
  }
  .smrt-support-panel__root :global(textarea) {
    padding: 0.75rem;
  }
}

@layer smrt.theme {
  .smrt-support-panel__root {
    --smrt-support-panel-surface: #0a0a0e;
    --smrt-support-panel-field: #050507;
    --smrt-support-panel-ink: #f2f2f5;
    --smrt-support-panel-line: #666675;
    --smrt-support-panel-accent: #e12d39;
    --smrt-support-panel-action: #ab202a;
    --smrt-hairline: 0.0625rem solid var(--smrt-support-panel-line);
    --smrt-focus-ring-color: var(--smrt-support-panel-accent);
    --smrt-focus-ring-width: 0.125rem;
    --smrt-focus-ring-offset: 0.125rem;

    color-scheme: dark;
    accent-color: var(--smrt-support-panel-accent);
    color: var(--smrt-support-panel-ink);
    background: var(--smrt-support-panel-surface);
    border: 0.0625rem solid var(--smrt-support-panel-accent);
    border-radius: 0.4375rem;
  }
  .smrt-support-panel__root :global(button),
  .smrt-support-panel__root :global(select),
  .smrt-support-panel__root :global(textarea) {
    font: inherit;
    color: inherit;
    background: var(--smrt-support-panel-field);
    border: 0.0625rem solid var(--smrt-support-panel-line);
    border-radius: 0.25rem;
  }
  .smrt-support-panel__switch button {
    border-color: transparent;
    border-block-end: 0.125rem solid transparent;
    border-radius: 0;
    background: transparent;
  }
  .smrt-support-panel__switch button[aria-pressed='true'] {
    border-block-end-color: var(--smrt-support-panel-accent);
  }
  .smrt-support-panel__root :global(button[type='submit']:not(:disabled)) {
    background: var(--smrt-support-panel-action);
    border-color: var(--smrt-support-panel-accent);
  }
  .smrt-support-panel__root :global(:is(button, input, select, textarea, summary):focus-visible) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  @media (forced-colors: active) {
    .smrt-support-panel__switch button[aria-pressed='true'] {
      border-block-end-color: Highlight;
    }
  }
}
</style>
