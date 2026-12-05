<script lang="ts">
import type {
  InferenceHistoryRequestView,
  InferenceHistoryView,
} from '../../types.js';
import InferenceSettingsPanel from '../InferenceSettingsPanel.svelte';

interface HistoryContextHarnessProps {
  onHistory: (
    request: InferenceHistoryRequestView,
  ) => Promise<InferenceHistoryView>;
}
const { onHistory }: HistoryContextHarnessProps = $props();
let context = $state('tenant-one');
</script>
<button type="button" onclick={() => { context = 'tenant-two'; }}>Switch tenant</button>
<InferenceSettingsPanel contextKey={context} {onHistory} />
