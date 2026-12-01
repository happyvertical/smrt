<script lang="ts">
/**
 * ModeSwitch — a Basic/Advanced toggle built on SegmentedControl.
 *
 * An optional composition for PolicyField-wrapped forms. Reads and writes the
 * provider's reactive mode state. Must be used inside a FieldPolicyProvider.
 *
 * Uses `@happyvertical/smrt-ui/forms`'s SegmentedControl (exported from there,
 * not `./ui` — see the plan-review addendum in #2048).
 */

import type { SegmentedControlOption } from '@happyvertical/smrt-ui/forms';
import { SegmentedControl } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { getFieldPolicyContext } from '../context.svelte.js';
import { M } from '../i18n.js';

export interface Props {
  /** Accessible label for the segmented control. */
  label?: string;
  /** Additional class. */
  class?: string;
}

const { t } = useI18n();
let { label, class: className = '' }: Props = $props();

const context = getFieldPolicyContext();

const options: SegmentedControlOption[] = $derived([
  { value: 'basic', label: t(M['fields.mode.basic']) },
  { value: 'advanced', label: t(M['fields.mode.advanced']) },
]);

function onValueChange(value: string | number): void {
  // Validate before setting — SegmentedControl hands back `string | number`,
  // and a stray value must never corrupt the mode state.
  if (value === 'basic' || value === 'advanced') {
    context.mode.set(value);
  }
}
</script>

<SegmentedControl
  {options}
  label={label ?? t(M['fields.mode.label'])}
  value={context.mode.current}
  onvaluechange={onValueChange}
  class={className}
/>
