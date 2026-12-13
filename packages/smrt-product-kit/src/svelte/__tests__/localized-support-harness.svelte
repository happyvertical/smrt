<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import MyRequests from '../MyRequests.svelte';
import ReportProblem, {
  type Props as ReportProps,
} from '../ReportProblem.svelte';
import SupportPanel from '../SupportPanel.svelte';

const {
  store,
  view,
  open,
  ...props
}: ReportProps & {
  store: I18nStore;
  view: 'report' | 'requests' | 'panel';
  open?: boolean;
} = $props();
setI18nContext(untrack(() => store));
</script>

{#if view === 'report'}
  <ReportProblem {...props} />
{:else if view === 'panel'}
  <SupportPanel api={props.api} {open} />
{:else}
  <MyRequests api={props.api} heading={props.heading} active={props.active} />
{/if}
