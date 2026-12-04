<script lang="ts">
import { untrack } from 'svelte';
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '../../../i18n/context.svelte.js';
import PermissionPicker, {
  type PermissionPickerItem,
} from '../PermissionPicker.svelte';

let {
  permissions,
  selected = [],
  disabled = false,
  name,
  snapshot,
}: {
  permissions: PermissionPickerItem[];
  selected?: string[];
  disabled?: boolean;
  name?: string;
  snapshot?: I18nSnapshot;
} = $props();
const i18n = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  i18n.snapshot = snapshot;
});
</script>

<form aria-label="Role grants">
  <PermissionPicker {permissions} {selected} {disabled} {name} />
</form>
