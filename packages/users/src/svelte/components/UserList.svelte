<script lang="ts">
import type { Profile } from '@happyvertical/smrt-profiles';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { User } from '@happyvertical/smrt-users';
import type { Snippet } from 'svelte';
import { M } from '../i18n.js';
import UserCard from './UserCard.svelte';

const { t } = useI18n();

interface UserWithProfile {
  user: User;
  profile: Profile;
  role?: string;
}

export interface Props {
  /** Array of users with profiles to display. */
  users: UserWithProfile[];
  /** ID of the currently selected user. */
  selectedId?: string | null;
  /** Callback invoked with the user when a user is selected. */
  onselect?: (user: User) => void;
  /** Message displayed when the user list is empty. */
  emptyMessage?: string;
  /** Optional snippet to render a custom empty state. */
  empty?: Snippet;
  /** Shows a loading spinner while users are being fetched. */
  loading?: boolean;
  /** A failed fetch; hosts keep technical errors out of the interface. */
  failed?: boolean;
}

const {
  users,
  selectedId = null,
  onselect,
  emptyMessage,
  empty,
  loading = false,
  failed = false,
}: Props = $props();
</script>

<div class="smrt-user-list__root" data-smrt-component="UserList">
  {#if loading}
    <div class="smrt-user-list__progress" data-smrt-part="progress" role="status">
      <div class="smrt-user-list__spinner" data-smrt-part="spinner"></div>
      <span>{t(M['users.user_list.loading_users'])}</span>
    </div>
  {:else if failed}
    <p role="alert">{t(M['users.management.load_failed'])}</p>
  {:else if users.length === 0}
    {#if empty}
      {@render empty()}
    {:else}
      <div class="smrt-user-list__empty" data-smrt-part="empty">{emptyMessage ?? t(M['users.management.empty'])}</div>
    {/if}
  {:else}
    {#each users as { user, profile, role } (user.id)}
      <UserCard
        {user}
        {profile}
        {role}
        status={user.status}
        selected={selectedId === user.id}
        onclick={onselect ? () => onselect(user) : undefined}
      />
    {/each}
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-user-list__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-user-list__progress {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--smrt-spacing-sm, 0.75rem);
    padding: var(--smrt-spacing-xl, 2rem);
  }
  .smrt-user-list__spinner {
    width: 1.25rem;
    height: 1.25rem;
  }
  .smrt-user-list__empty {
    padding: var(--smrt-spacing-xl, 2rem);
  }
}

@layer smrt.theme {
  .smrt-user-list__progress {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-user-list__spinner {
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
  .smrt-user-list__empty {
    text-align: center;
    color: var(--smrt-color-on-surface-variant);
    background: var(--smrt-color-surface-container-low);
    border: 1px dashed var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-medium, 0.5rem);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-user-list__spinner {
      animation: none;
    }
  }
}

</style>
