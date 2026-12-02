<script lang="ts">
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();

import CodeSelect from './CodeSelect.svelte';
import { provinceOptions } from './code-select-options.js';
import type { ProvinceSelectProps } from './code-select-types.js';
export interface Props extends ProvinceSelectProps {}
let {
  value = $bindable(''),
  options,
  locale: providedLocale,
  country = '',
  ...rest
}: Props = $props();

const locale = $derived(providedLocale ?? i18n.locale);

let control: CodeSelect | undefined = $state();
const choices = $derived(options ?? provinceOptions(country));
/** Focus the active native control. */
export function focus(): void {
  control?.focus();
}
/** Return the actual native control, or null before mounting. */
export function getElement() {
  return control?.getElement() ?? null;
}
</script>
<CodeSelect {...rest} bind:this={control} bind:value options={choices} freeText={choices === undefined} />
