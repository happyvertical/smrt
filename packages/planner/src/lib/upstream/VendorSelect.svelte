<!--
  STAND-IN for `VendorSelect` of `@happyvertical/smrt-commerce/svelte`
  (happyvertical/smrt#3602). Presentation-only: data comes from the caller's
  `search(query)` and `resolve(id)`, which return the commerce party DTO
  (`VendorDisplayData`, whose `profile.name` is the label). Shows the
  profile name plus status, with an optional "New vendor" action.
  Registered in `selects.ts` as the selector for
  `@happyvertical/smrt-commerce:Vendor`. When #3602 ships, import the
  published component and delete this file.
-->
<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { RelationInput } from '@happyvertical/smrt-svelte/forms';
import { vendorOption } from './partySelect.ts';
import type { VendorDisplayData } from './partyTypes.ts';

interface VendorSelectProps {
  value?: string;
  name: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  search: (query: string) => Promise<VendorDisplayData[]>;
  resolve: (id: string) => Promise<VendorDisplayData | null>;
  onCreate?: () => void;
  createLabel?: string;
  onchange?: (id: string) => void;
}

let {
  value = $bindable(''),
  name,
  label,
  required = false,
  disabled = false,
  error,
  search,
  resolve,
  onCreate,
  createLabel,
  onchange,
}: VendorSelectProps = $props();
</script>

<RelationInput
  bind:value
  {name}
  label={label ?? i18n.t(M["planner.copy.vendor_f8aa82"])}
  {required}
  {disabled}
  error={i18n.message(error)}
  {onCreate}
  createLabel={createLabel ?? i18n.t(M["planner.copy.new_vendor_30043a"])}
  {onchange}
  search={async (query) => (await search(query)).map(vendorOption)}
  resolve={async (id) => {
    const found = await resolve(id);
    return found ? { id: found.id, label: found.profile.name } : null;
  }}
/>
