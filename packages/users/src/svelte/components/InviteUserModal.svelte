<script lang="ts">
import { Modal } from '@happyvertical/smrt-ui/feedback';
import { Form, Input, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { Role, Tenant } from '@happyvertical/smrt-users';
import { M } from '../i18n.js';

const { t } = useI18n();

export interface Props {
  /** Controls whether the invitation modal is visible. */
  open: boolean;
  /** Tenant context for the invitation. */
  tenant: Tenant;
  /** Available roles that can be assigned to the invited user. */
  roles: Role[];
  /** Callback invoked with email, role, and send preference when form is submitted. */
  onsubmit: (data: {
    email: string;
    roleId: string;
    sendEmail: boolean;
  }) => void | Promise<void>;
  /** Callback invoked to close the invitation modal. */
  onclose: () => void;
  /** Blocks form submission while invitation is being processed. */
  loading?: boolean;
}

const {
  open,
  tenant,
  roles,
  onsubmit,
  onclose,
  loading = false,
}: Props = $props();

const formId = $props.id();

let email = $state('');
let roleId = $state('');
let sendEmail = $state(true);
let error = $state('');

// Set default role to 'member' if available
$effect(() => {
  if (roles.length > 0 && !roleId) {
    const memberRole = roles.find((r) => r.slug === 'member');
    roleId = memberRole?.id ?? roles[0].id ?? '';
  }
});

async function handleSubmit() {
  error = '';

  if (!email) {
    error = M['users.management.email_required'];
    return;
  }

  if (!roleId) {
    error = M['users.management.role_required'];
    return;
  }

  try {
    await onsubmit({ email, roleId, sendEmail });
  } catch {
    error = M['users.management.invite_failed'];
  }
}

function handleClose() {
  email = '';
  roleId = '';
  sendEmail = true;
  error = '';
  onclose();
}
</script>

<!--
  Adopts the smrt-ui Modal (native <dialog>.showModal()) for the focus trap,
  focus restore, top-layer rendering, and Escape handling that the previous
  hand-rolled dialog lacked (#1399 a11y blocker).
-->
<Modal
  {open}
  onClose={handleClose}
  size="sm"
  title={t(M['users.invite_user_modal.title'], { tenantName: tenant.name })}
  ariaLabel={t(M['users.invite_user_modal.title'], { tenantName: tenant.name })}
  closeOnBackdrop={!loading}
  closeOnEscape={!loading}
>
  <div class="smrt-invite-user-modal__root" data-smrt-part="body">
    <Form id={formId} class="invite-form" onsubmit={handleSubmit}>
      {#if error}
        <div class="smrt-invite-user-modal__error" data-smrt-part="error" role="alert">{t(error)}</div>
      {/if}

      <div class="smrt-invite-user-modal__field" data-smrt-part="field">
        <label for={`${formId}-email`}>{t(M['users.invite_user_modal.email_address'])}</label>
        <Input
          id={`${formId}-email`}
          type="email"
          bind:value={email}
          placeholder={t(M['users.invite_user_modal.email_placeholder'])}
          disabled={loading}
          required
        />
      </div>

      <div class="smrt-invite-user-modal__field" data-smrt-part="field">
        <label for={`${formId}-role`}>{t(M['users.management.role'])}</label>
        <Select id={`${formId}-role`} bind:value={roleId} disabled={loading} aria-describedby={`${formId}-role-help`}>
          {#each roles as role (role.id)}
            <option value={role.id}>{role.name}</option>
          {/each}
        </Select>
        <p id={`${formId}-role-help`} class="smrt-invite-user-modal__hint">{roles.find((role) => role.id === roleId)?.description ?? ''}</p>
      </div>

      <div class="smrt-invite-user-modal__checkbox-field" data-smrt-part="control">
        <!-- raw-primitive-allow: native checkbox; no Provider-free checkbox primitive (Toggle is a switch with different semantics, CheckboxInput requires a Provider) -->
        <input id={`${formId}-send-email`} type="checkbox" bind:checked={sendEmail} disabled={loading} />
        <label for={`${formId}-send-email`}>{t(M['users.invite_user_modal.send_invitation_email'])}</label>
      </div>

      {#if !sendEmail}
        <div class="smrt-invite-user-modal__hint" data-smrt-part="description">
          {t(M['users.invite_user_modal.pending_hint'])}
        </div>
      {/if}
    </Form>
  </div>

  {#snippet footer()}
    <Button variant="secondary" type="button" onclick={handleClose} disabled={loading}>
      {t(M['users.management.cancel'])}
    </Button>
    <Button variant="primary" type="submit" form={formId} disabled={loading}>
      {#if loading}
        {t(M['users.invite_user_modal.sending'])}
      {:else}
        {t(M['users.invite_user_modal.send_invite'])}
      {/if}
    </Button>
  {/snippet}
</Modal>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  /* The dialog chrome (backdrop, surface, header, footer bar, close button) is
  supplied by the smrt-ui Modal. Only the form-content + footer-button styles
  live here. */
  .smrt-invite-user-modal__root :global(.invite-form) {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-md, 1rem);
  }
  .smrt-invite-user-modal__error {
    padding: var(--smrt-spacing-sm, 0.75rem);
  }
  .smrt-invite-user-modal__field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  .smrt-invite-user-modal__checkbox-field {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
  }
  .smrt-invite-user-modal__checkbox-field input {
    width: 1rem;
    height: 1rem;
  }
  .smrt-invite-user-modal__hint {
    padding: var(--smrt-spacing-sm, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-invite-user-modal__error {
    background: var(--smrt-color-error-container);
    border: 1px solid var(--smrt-color-error);
    border-radius: var(--smrt-radius-medium, 0.5rem);
    color: var(--smrt-color-on-error-container);
    font: var(--smrt-typography-body-medium-font, 0.875rem / 1.25 sans-serif);
  }
  label {
    font: var(--smrt-typography-body-medium-font, 500 0.875rem / 1.25 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-invite-user-modal__checkbox-field input {
    accent-color: var(--smrt-color-primary);
  }
  .smrt-invite-user-modal__checkbox-field label {
    font-weight: var(--smrt-typography-weight-normal, 400);
  }
  .smrt-invite-user-modal__hint {
    font: var(--smrt-typography-body-small-font, 0.75rem / 1.25 sans-serif);
    color: var(--smrt-color-on-surface-variant);
    background: var(--smrt-color-surface-container-low);
    border-radius: var(--smrt-radius-small, 0.25rem);
  }
}

</style>
