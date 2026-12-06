<script lang="ts">
import type { Membership, Tenant } from '@happyvertical/smrt-types';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

export interface Props {
  /** User's tenant memberships. */
  memberships: Membership[];
  /** Map of tenant IDs to tenant objects. */
  tenants: Map<string, Tenant>;
  /** ID of the currently selected tenant. */
  currentTenantId: string;
  /** Fired when the user selects a different tenant. */
  onchange?: (tenantId: string) => void;
}

const { memberships, tenants, currentTenantId, onchange }: Props = $props();

const { t } = useI18n();

const currentTenant = $derived(tenants.get(currentTenantId));

function handleChange(event: Event) {
  const select = event.target as HTMLSelectElement;
  onchange?.(select.value);
}
</script>

<div class="smrt-tenant-switcher__root" data-smrt-component="TenantSwitcher">
  {#if memberships.length <= 1}
    <span class="smrt-tenant-switcher__name" data-smrt-part="title">{currentTenant?.name ?? t(M['tenancy.tenant_switcher.unknown'])}</span>
  {:else}
    <!-- raw-primitive-allow: the Select form primitive lives in @happyvertical/smrt-svelte, which transitively depends on smrt-tenancy (smrt-svelte to smrt-languages to smrt-tenancy), so importing it would create a DAG cycle (#1582); the native select element retains full keyboard/AT a11y -->
    <select aria-label={t(M['tenancy.tenant_switcher.label'])} value={currentTenantId} onchange={handleChange} class="smrt-tenant-switcher__select" data-smrt-part="input">
      {#each memberships as membership}
        {#if membership.tenantId}
          {@const tenant = tenants.get(membership.tenantId)}
          <option value={membership.tenantId}>
            {tenant?.name ?? t(M['tenancy.tenant_switcher.unknown'])}
          </option>
        {/if}
      {/each}
    </select>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-tenant-switcher__root {
    max-inline-size: 100%;
    display: inline-flex;
    align-items: center;
  }
  .smrt-tenant-switcher__select {
    max-inline-size: 100%;
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 1rem);
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-tenant-switcher__name {
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-tenant-switcher__select {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium, 0.5rem);
    background: var(--smrt-color-surface, white);
    font: var(--smrt-typography-body-medium-font, 0.875rem / 1.25 sans-serif);
    transition: border-color var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-tenant-switcher__select:focus {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-tenant-switcher__select {
      transition: none;
    }
  }
}

</style>
