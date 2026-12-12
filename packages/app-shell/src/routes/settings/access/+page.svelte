<script lang="ts">
import { Card } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';
import { localizeStoredMessage } from '../../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { untrack } from 'svelte';
import type {
  GuestFieldRestriction,
  GuestModelRestriction,
} from '#lib/objects/GuestModelConfig.ts';

const modelReasonMessages = {
  unknown: ShellM['app_shell.access.guest_model_unknown'],
  shared_table: ShellM['app_shell.access.guest_model_shared_table'],
  profile: ShellM['app_shell.access.guest_model_profile'],
} satisfies Record<GuestModelRestriction, string>;

const fieldReasonMessages = {
  system: ShellM['app_shell.access.guest_field_system'],
  calculated: ShellM['app_shell.access.guest_field_calculated'],
  reference: ShellM['app_shell.access.guest_field_reference'],
} satisfies Record<GuestFieldRestriction, string>;

import type { PageProps } from './$types';

let { data }: PageProps = $props();
let rows = $state(untrack(() => data.models));
let guestHosted = $state(untrack(() => data.guestHosted));
let allowedOrigins = $state(untrack(() => data.allowedOrigins));
let originDraft = $state('');
let message = $state('');
let busy = $state(false);

type Action = 'read' | 'create' | 'update';
const columns: { action: Action; label: string }[] = $derived([
  { action: 'read', label: shellT(ShellM['app_shell.page.see']) },
  { action: 'create', label: shellT(ShellM['app_shell.page.add']) },
  { action: 'update', label: shellT(ShellM['app_shell.page.change']) },
]);

async function sendAccessPut(payload: Record<string, unknown>) {
  const response = await fetch('/api/shell/access', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      body.error ?? shellT(ShellM['app_shell.page.the_change_was_not_saved']),
    );
  rows = body.models;
  if (typeof body.guestHosted === 'boolean') guestHosted = body.guestHosted;
  if (Array.isArray(body.allowedOrigins)) allowedOrigins = body.allowedOrigins;
}

async function put(model: string, action: Action, allowed: boolean) {
  await sendAccessPut({ model, action, allowed });
}

async function reload() {
  const response = await fetch('/api/shell/access');
  if (!response.ok) return;
  const body = await response.json();
  rows = body.models;
  if (typeof body.guestHosted === 'boolean') guestHosted = body.guestHosted;
  if (Array.isArray(body.allowedOrigins)) allowedOrigins = body.allowedOrigins;
}

async function toggle(
  box: HTMLInputElement,
  model: string,
  action: Action,
  allowed: boolean,
) {
  busy = true;
  message = '';
  try {
    const row = rows.find((r) => r.model === model);
    // Adding or changing returns the record, so seeing it comes first.
    if (allowed && action !== 'read' && row && !row.read)
      await put(model, 'read', true);
    await put(model, action, allowed);
    message = ShellM['app_shell.page.saved'];
  } catch (e) {
    message =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_change_was_not_saved'];
    // The box must show what the server holds, not what was clicked.
    box.checked = !allowed;
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}

async function toggleGuestRead(
  box: HTMLInputElement,
  model: string,
  allowed: boolean,
) {
  busy = true;
  message = '';
  try {
    await sendAccessPut({ audience: 'guest', model, action: 'read', allowed });
    message = ShellM['app_shell.page.saved'];
  } catch (e) {
    message =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_change_was_not_saved'];
    box.checked = !allowed;
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}

function defaultGuestFields(model: string): string[] {
  const row = rows.find((r) => r.model === model);
  if (!row) return [];
  if (row.guest.allowedFields.length > 0) return [...row.guest.allowedFields];
  return row.guest.fields.filter((f) => f.eligible).map((f) => f.name);
}

async function toggleGuestCreate(
  box: HTMLInputElement,
  model: string,
  allowed: boolean,
) {
  busy = true;
  message = '';
  try {
    await sendAccessPut(
      allowed
        ? {
            audience: 'guest',
            model,
            action: 'create',
            allowed: true,
            allowedFields: defaultGuestFields(model),
          }
        : { audience: 'guest', model, action: 'create', allowed: false },
    );
    message = ShellM['app_shell.page.saved'];
  } catch (e) {
    message =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_change_was_not_saved'];
    box.checked = !allowed;
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}

async function toggleGuestField(
  box: HTMLInputElement,
  model: string,
  fieldName: string,
  checked: boolean,
) {
  const row = rows.find((r) => r.model === model);
  if (!row) return;
  const current = new Set(row.guest.allowedFields);
  if (checked) current.add(fieldName);
  else current.delete(fieldName);
  busy = true;
  message = '';
  try {
    await sendAccessPut({
      audience: 'guest',
      model,
      action: 'create',
      allowed: true,
      allowedFields: [...current],
    });
    message = ShellM['app_shell.page.saved'];
  } catch (e) {
    message =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_change_was_not_saved'];
    box.checked = !checked;
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}

async function addOrigin(event: SubmitEvent) {
  event.preventDefault();
  const trimmed = originDraft.trim();
  if (!trimmed) return;
  busy = true;
  message = '';
  try {
    await sendAccessPut({ allowedOrigins: [...allowedOrigins, trimmed] });
    originDraft = '';
    message = ShellM['app_shell.page.saved'];
  } catch (e) {
    message =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_origin_was_not_saved'];
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}

async function removeOrigin(origin: string) {
  busy = true;
  message = '';
  try {
    await sendAccessPut({
      allowedOrigins: allowedOrigins.filter((item) => item !== origin),
    });
    message = ShellM['app_shell.page.saved'];
  } catch (e) {
    message =
      e instanceof Error
        ? e.message
        : ShellM['app_shell.page.the_origin_was_not_removed'];
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}
</script>
<svelte:head><title>{shellT(ShellM["app_shell.page.staff_public_access"])}</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellAccessSettings">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>{shellT(ShellM["app_shell.page.staff_access"])}</h1>
      <p class="smrt-app-shell__sub">{shellT(ShellM["app_shell.page.choose_what_the_people_you_have_added_and_visitors_without_an_account_may_d"])}</p>
    </div>
  </header>

  {#if rows.length === 0}
    <p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.page.your_app_has_nothing_to_share_yet"])}</p>
  {:else}
    <Card padding="sm" data-smrt-part="panel">
      <table class="smrt-app-shell__table">
        <thead>
          <tr>
            <th scope="col">{shellT(ShellM["app_shell.page.records"])}</th>
            {#each columns as col (col.action)}<th scope="col">{col.label}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.model)}
            <tr>
              <th scope="row">{row.label}</th>
              {#if row.grantable}
                {#each columns as col (col.action)}
                  <td>
                    <input
                      type="checkbox"
                      aria-label="{col.label} {row.label.toLowerCase()}"
                      checked={row[col.action]}
                      disabled={busy}
                      onchange={(e) => toggle(e.currentTarget, row.model, col.action, e.currentTarget.checked)}
                    />
                  </td>
                {/each}
              {:else}
                <td colspan="3" class="smrt-app-shell__muted">{shellT(ShellM["app_shell.page.shares_its_table_with_another_kind_of_record_so_it_cannot_be_shared"])}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </Card>

    <Card as="section" padding="sm" data-smrt-part="guest-panel" aria-labelledby="public-access-heading">
      <h2 id="public-access-heading">{shellT(ShellM["app_shell.page.public_guest_access"])}</h2>
      <p class="smrt-app-shell__sub">
        {shellT(ShellM["app_shell.page.visitors_without_an_account_can_never_edit_or_delete_records_public_submiss"])}
      </p>
      {#if !guestHosted}
        <p class="smrt-app-shell__muted" role="note" data-smrt-part="guest-hosting-note">
          {shellT(ShellM["app_shell.page.public_guest_access_runs_only_on_a_hosted_cloud_workspace_with_postgresql_r"])}
        </p>
      {/if}
      <table class="smrt-app-shell__table">
        <thead>
          <tr>
            <th scope="col">{shellT(ShellM["app_shell.page.records"])}</th>
            <th scope="col">{shellT(ShellM["app_shell.page.visible_to_the_public"])}</th>
            <th scope="col">{shellT(ShellM["app_shell.page.accept_public_submissions"])}</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.model)}
            <tr>
              <th scope="row">{row.label}</th>
              {#if row.guest.grantable}
                <td>
                  <input
                    type="checkbox"
                    aria-label={shellT(ShellM["app_shell.page.visible_to_the_public_721f7e"], { value1: row.label })}
                    checked={row.guest.read}
                    disabled={busy}
                    onchange={(e) => toggleGuestRead(e.currentTarget, row.model, e.currentTarget.checked)}
                  />
                </td>
                <td>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={shellT(ShellM["app_shell.page.accept_public_submissions_dc895b"], { value1: row.label })}
                      checked={row.guest.create}
                      disabled={busy || row.guest.fields.every((f) => !f.eligible)}
                      onchange={(e) => toggleGuestCreate(e.currentTarget, row.model, e.currentTarget.checked)}
                    />
                    {shellT(ShellM["app_shell.page.allow_submissions"])}
                  </label>
                  {#if row.guest.create}
                    <div data-smrt-part="guest-fields">
                      {#each row.guest.fields as field (field.name)}
                        <label>
                          <input
                            type="checkbox"
                            aria-label={shellT(ShellM["app_shell.page.allow_public_field_on_f1b9d6"], { value1: field.label, value2: row.label })}
                            checked={row.guest.allowedFields.includes(field.name)}
                            disabled={busy || !field.eligible || field.required}
                            onchange={(e) => toggleGuestField(e.currentTarget, row.model, field.name, e.currentTarget.checked)}
                          />
                          {field.label}{#if field.required} {shellT(ShellM["app_shell.page.required"])}{:else if field.reasonCode || field.reason}{` (${field.reasonCode ? shellT(fieldReasonMessages[field.reasonCode]) : field.reason})`}{/if}
                        </label>
                      {/each}
                    </div>
                  {/if}
                </td>
              {:else}
                <td colspan="2" class="smrt-app-shell__muted">{row.guest.reasonCode ? shellT(modelReasonMessages[row.guest.reasonCode]) : row.guest.reason ?? shellT(ShellM["app_shell.page.cannot_be_shared_publicly"])}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </Card>
  {/if}

  <Card as="section" padding="sm" data-smrt-part="origins-panel" aria-labelledby="allowed-origins-heading">
    <h2 id="allowed-origins-heading">{shellT(ShellM["app_shell.page.allowed_crosssite_origins"])}</h2>
    <p class="smrt-app-shell__sub">
      {shellT(ShellM["app_shell.page.exact_website_origins_such_as"])} <code>{shellT(ShellM["app_shell.access.origin_example"])}</code>{shellT(ShellM["app_shell.page.allowed_to_read_public_records_or_submit_public_forms_without_a_session_coo"])}
    </p>
    <form onsubmit={addOrigin}>
      <input
        type="text"
        aria-label={shellT(ShellM["app_shell.page.add_allowed_origin"])}
        placeholder={shellT(ShellM["app_shell.access.origin_example"])}
        bind:value={originDraft}
        disabled={busy}
      />
      <button type="submit" disabled={busy || !originDraft.trim()}>{shellT(ShellM["app_shell.page.add_origin"])}</button>
    </form>
    {#if allowedOrigins.length === 0}
      <p class="smrt-app-shell__muted">{shellT(ShellM["app_shell.page.no_external_origins_allowed_sameorigin_only"])}</p>
    {:else}
      <ul>
        {#each allowedOrigins as origin (origin)}
          <li>
            <code>{origin}</code>
            <button
              type="button"
              aria-label={shellT(ShellM["app_shell.page.remove_origin_93f8bc"], { origin: origin })}
              disabled={busy}
              onclick={() => removeOrigin(origin)}
            >
              {shellT(ShellM["app_shell.page.remove"])}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </Card>

  <p role="status" aria-live="polite">{localizeStoredMessage(message,shellT)}</p>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__page > :global([data-smrt-component='Card'] + [data-smrt-component='Card']) {
    margin-block-start: var(--smrt-spacing-3);
  }
}
</style>
