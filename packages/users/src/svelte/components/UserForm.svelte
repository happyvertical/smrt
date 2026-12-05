<script lang="ts">
import type { Profile } from '@happyvertical/smrt-profiles';
import { UserStatus } from '@happyvertical/smrt-types';
import { Form, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { User } from '@happyvertical/smrt-users';
import { M } from '../i18n.js';

const { t } = useI18n();

export interface Props {
  /** Optional user account for editing; null creates a new user. */
  user?: User | null;
  /** Optional user profile for editing. */
  profile?: Profile | null;
  /** Callback invoked with name, email, and status when form is submitted. */
  onsubmit: (data: {
    name: string;
    email: string;
    status: UserStatus;
  }) => void | Promise<void>;
  /** Callback invoked when the form is canceled. */
  oncancel?: () => void;
  /** Blocks form input while user changes are being processed. */
  loading?: boolean;
}

const {
  user = null,
  profile = null,
  onsubmit,
  oncancel,
  loading = false,
}: Props = $props();

const formId = $props.id();

function getInitialFormState() {
  return {
    name: profile?.name ?? '',
    email: user?.email ?? '',
    status: user?.status ?? UserStatus.ACTIVE,
    user,
    profile,
  };
}

const initialFormState = getInitialFormState();
let name = $state(initialFormState.name);
let email = $state(initialFormState.email);
let status = $state(initialFormState.status);
let appliedUser: User | null = initialFormState.user;
let appliedProfile: Profile | null = initialFormState.profile;

// Drive the options from the enum so the form can never offer a value that
// isn't a real UserStatus (previously offered `deactivated`, which is not an
// enum member, and omitted `inactive`).
const statusOptions = $derived(
  Object.values(UserStatus).map((value) => ({
    value,
    label: t(M[`users.management.${value}`]),
  })),
);
let saveFailed = $state(false);

$effect(() => {
  if (appliedUser === user && appliedProfile === profile) {
    return;
  }

  appliedUser = user;
  appliedProfile = profile;
  name = profile?.name ?? '';
  email = user?.email ?? '';
  status = user?.status ?? UserStatus.ACTIVE;
});

async function handleSubmit() {
  saveFailed = false;
  try {
    await onsubmit({ name, email, status });
  } catch {
    saveFailed = true;
  }
}
</script>

<div class="smrt-user-form__root" data-smrt-component="UserForm">
  {#if saveFailed}<p role="alert">{t(M['users.management.save_failed'])}</p>{/if}
  <Form class="user-form" onsubmit={handleSubmit}>
    <div class="smrt-user-form__field" data-smrt-part="field">
      <label for={`${formId}-name`}>{t(M['users.management.name'])}</label>
      <Input id={`${formId}-name`} type="text" bind:value={name} required disabled={loading} />
    </div>

    <div class="smrt-user-form__field" data-smrt-part="field">
      <label for={`${formId}-email`}>{t(M['users.management.email'])}</label>
      <Input id={`${formId}-email`} type="email" bind:value={email} required disabled={loading || !!user} />
      {#if user}
        <span class="smrt-user-form__hint" data-smrt-part="description">{t(M['users.user_form.email_cannot_be_changed'])}</span>
      {/if}
    </div>

    <div class="smrt-user-form__field" data-smrt-part="field">
      <label for={`${formId}-status`}>{t(M['users.management.status'])}</label>
      <Select id={`${formId}-status`} bind:value={status} disabled={loading}>
        {#each statusOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </Select>
    </div>

    <div class="smrt-user-form__actions" data-smrt-part="actions">
      {#if oncancel}
        <Button variant="secondary" type="button" onclick={oncancel} disabled={loading}>
          {t(M['users.management.cancel'])}
        </Button>
      {/if}
      <Button variant="primary" type="submit" disabled={loading}>
        {#if loading}
          {t(M['users.management.saving'])}
        {:else}
          {t(user ? M['users.management.update'] : M['users.management.create'])}
        {/if}
      </Button>
    </div>
  </Form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-user-form__root :global(.user-form) {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-md, 1rem);
  }
  .smrt-user-form__field {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-user-form__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--smrt-spacing-sm, 0.5rem);
    margin-top: var(--smrt-spacing-sm, 0.5rem);
  }
}

@layer smrt.theme {
  label {
    font: var(--smrt-typography-body-medium-font, 500 0.875rem / 1.25 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-user-form__hint {
    font: var(--smrt-typography-body-small-font, 0.75rem / 1.25 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
