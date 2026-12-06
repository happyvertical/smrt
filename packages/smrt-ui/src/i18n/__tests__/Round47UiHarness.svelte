<script lang="ts">
import { untrack } from 'svelte';
import ListSortSelect from '../../components/data/ListSortSelect.svelte';
import SortableHeader from '../../components/data/SortableHeader.svelte';
import ConfidenceBadge from '../../components/display/ConfidenceBadge.svelte';
import CurrencyDisplay from '../../components/display/CurrencyDisplay.svelte';
import DocumentViewer, {
  type Props as ViewerProps,
} from '../../components/display/DocumentViewer.svelte';
import LoadingOverlay from '../../components/feedback/LoadingOverlay.svelte';
import Progress from '../../components/feedback/Progress.svelte';
import ProgressBar from '../../components/feedback/ProgressBar.svelte';
import Form from '../../components/forms/Form.svelte';
import RangeSlider from '../../components/forms/RangeSlider.svelte';
import Slider from '../../components/forms/Slider.svelte';
import { type I18nStore, setI18nContext } from '../context.svelte.js';

const {
  store,
  view,
  overlayProgress = 12.5,
  viewer,
  rangeChanged,
}: {
  store: I18nStore;
  view: 'currency' | 'progress' | 'sort-confidence' | 'viewer' | 'slider';
  overlayProgress?: number;
  viewer?: ViewerProps;
  rangeChanged?: (value: { min: number; max: number }) => void;
} = $props();
setI18nContext(untrack(() => store));

const columns = [
  { id: 'when', kind: 'date', label: 'Caller Date' },
  { id: 'count', kind: 'number', label: 'Caller Count' },
  { id: 'name', kind: 'text', label: 'Caller Name' },
] as const;
</script>

{#if view === 'currency'}
  <CurrencyDisplay amount={12345} currency="   " />
  <CurrencyDisplay amount={12345} currency={null as unknown as string} />
  <CurrencyDisplay amount={12345} currency="bad😀" />
  <CurrencyDisplay amount={12345} currency="EUR" />
{:else if view === 'progress'}
  <LoadingOverlay show message="Caller loading" progress={overlayProgress} />
  <Progress min={10} max={50} value={15} showValue label="Caller linear" />
  <Progress min={10} max={50} value={15} showValue label="Caller circular" variant="circular" />
  <Progress min={10} max={50} label="Caller pending" showValue />
  <Progress min={10} max={50} value={15} label="Caller hidden" />
  <div data-testid="rounded-progress"><ProgressBar value={5} max={40} showLabel /></div>
  <div data-testid="near-zero-progress"><ProgressBar value={-0.4} showLabel /></div>
  <div data-testid="raw-progress"><ProgressBar value={5} max={40} showValue /></div>
  <div data-testid="named-progress"><ProgressBar value={5} max={40} label="Caller bar" showLabel /></div>
{:else if view === 'sort-confidence'}
  <ListSortSelect columns={[...columns]} sort={{ columnId: 'when', direction: 'desc' }} />
  <SortableHeader columnId="title" label="Caller Header" as="div" sort={{ columnId: 'title', direction: 'desc' }} onSort={() => undefined} />
  <SortableHeader columnId="title" label="Caller Link" as="div" sort={{ columnId: 'title', direction: 'asc' }} href="/list?sort=title&dir=desc" />
  <ConfidenceBadge confidence={80} aria-label="Caller high" />
  <ConfidenceBadge confidence={50} aria-label="Caller medium" />
  <ConfidenceBadge confidence={49} aria-label="Caller low" />
{:else if view === 'viewer' && viewer}
  <DocumentViewer {...viewer} />
{:else if view === 'slider'}
  <Form aria-label="Caller controls">
    <Slider id="threshold" name="threshold" label="Caller threshold" unit=" mm" min={1.0001} max={1.0011} step={0.0001} value={1.0001} />
    <RangeSlider name="scale" label="Caller scale" minLabel="Caller min" maxLabel="Caller max" unit=" mm" min={1.0001} max={1.0011} step={0.0001} value={{ min: 1.0001, max: 1.0002 }} onvaluechange={rangeChanged} />
    <Slider name="formatted" label="Caller formatted" unit="unused" min={1.0001} max={1.0011} step={0.0001} value={1.0002} formatValue={(value) => `{SKU} ${value}`} />
    <Slider name="small" label="Caller small" min={1e-101} max={1.9e-101} step={3e-103} value={1.12e-101} />
  </Form>
{/if}
