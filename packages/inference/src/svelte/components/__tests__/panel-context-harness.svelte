<script lang="ts">
/**
 * Test harness: owns `contextKey` and `tiers` so a suite can switch the
 * editing context after an unsaved edit.
 */
import { untrack } from 'svelte';
import type { InferenceTierChange, InferenceTierView } from '../../types.js';
import type { InferenceSettingsPanelProps } from '../InferenceSettingsPanel.svelte';
import InferenceSettingsPanel from '../InferenceSettingsPanel.svelte';

interface Props {
  initial: InferenceTierView[];
  contextKey?: unknown;
  onSaveTier?: (change: InferenceTierChange) => void;
  onHistory?: InferenceSettingsPanelProps['onHistory'];
  onCompare?: InferenceSettingsPanelProps['onCompare'];
}

const {
  initial,
  contextKey: initialContextKey,
  onSaveTier,
  onHistory,
  onCompare,
}: Props = $props();

let tiers = $state.raw(untrack(() => initial));
let defaults = $state.raw<InferenceSettingsPanelProps['defaults']>({});
let contextKey = $state(untrack(() => initialContextKey));

export function setTiers(next: InferenceTierView[]): void {
  tiers = next;
}

export function resetDefaults(): void {
  defaults = {};
}

export function setContextKey(next: unknown): void {
  contextKey = next;
}
</script>

<InferenceSettingsPanel {tiers} {defaults} {contextKey} {onSaveTier} {onHistory} {onCompare} advancedOpen />
