<script lang="ts">
import '../../i18n/strings.foundation.js';
import type { Membership, Role, Tenant } from '@happyvertical/smrt-types';
import { M, useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import MembershipCard from './MembershipCard.svelte';

const { t } = useI18n();

interface MembershipWithContext {
  membership: Membership;
  tenant: Tenant;
  role: Role;
}

interface Props {
  /** Array of memberships with associated tenant and role data. */
  memberships: MembershipWithContext[];
  /** Fired when a membership is removed, passed the membership object. */
  onremove?: (membership: Membership) => void;
  /** Fired when a membership role changes, passed the membership object. */
  onchangerole?: (membership: Membership) => void;
  /** Message displayed when the memberships array is empty. */
  emptyMessage?: string;
  /** Custom empty state content; replaces emptyMessage when provided. */
  empty?: Snippet;
  /** Shows the loading spinner and hides membership cards. */
  loading?: boolean;
}

const {
  memberships,
  onremove,
  onchangerole,
  emptyMessage: providedEmptyMessage,
  empty,
  loading = false,
}: Props = $props();

const emptyMessage = $derived(
  providedEmptyMessage ?? t('ui.membership_list.empty_message'),
);
</script>

<div class="smrt-membership-list__root" data-smrt-component="MembershipList">
  {#if loading}
    <div class="smrt-membership-list__loading" data-smrt-part="status">
      <div class="smrt-membership-list__spinner" data-smrt-part="spinner"></div>
      <span>{t(M['ui.membership_list.loading'])}</span>
    </div>
  {:else if memberships.length === 0}
    {#if empty}
      {@render empty()}
    {:else}
      <div class="smrt-membership-list__empty" data-smrt-part="empty">{emptyMessage}</div>
    {/if}
  {:else}
    {#each memberships as { membership, tenant, role } (membership.id)}
      <MembershipCard
        {membership}
        {tenant}
        {role}
        onremove={onremove ? () => onremove(membership) : undefined}
        onchangerole={onchangerole ? () => onchangerole(membership) : undefined}
      />
    {/each}
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-membership-list__root {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .smrt-membership-list__loading {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    padding: 2rem;
  }
  .smrt-membership-list__spinner {
    width: 1.25rem;
    height: 1.25rem;
  }
  .smrt-membership-list__empty {
    padding: 2rem;
  }
}

@layer smrt.theme {
  .smrt-membership-list__loading {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-membership-list__spinner {
    border: 2px solid var(--smrt-color-outline-variant);
    border-top-color: var(--smrt-color-primary);
    border-radius: var(--smrt-radius-full);
    animation: spin 0.6s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .smrt-membership-list__empty {
    text-align: center;
    color: var(--smrt-color-on-surface-variant);
    background: var(--smrt-color-surface-variant);
    border: 1px dashed var(--smrt-color-outline);
    border-radius: 0.5rem;
  }
}

</style>
