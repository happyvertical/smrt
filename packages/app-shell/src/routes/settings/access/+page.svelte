<script lang="ts">
import { untrack } from 'svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
let rows = $state(untrack(() => data.models));
let guestHosted = $state(untrack(() => data.guestHosted));
let allowedOrigins = $state(untrack(() => data.allowedOrigins));
let originDraft = $state('');
let message = $state('');
let busy = $state(false);

type Action = 'read' | 'create' | 'update';
const columns: { action: Action; label: string }[] = [
  { action: 'read', label: 'See' },
  { action: 'create', label: 'Add' },
  { action: 'update', label: 'Change' },
];

async function sendAccessPut(payload: Record<string, unknown>) {
  const response = await fetch('/api/shell/access', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? 'The change was not saved.');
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
    message = 'Saved.';
  } catch (e) {
    message = e instanceof Error ? e.message : 'The change was not saved.';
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
    message = 'Saved.';
  } catch (e) {
    message = e instanceof Error ? e.message : 'The change was not saved.';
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
    message = 'Saved.';
  } catch (e) {
    message = e instanceof Error ? e.message : 'The change was not saved.';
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
    message = 'Saved.';
  } catch (e) {
    message = e instanceof Error ? e.message : 'The change was not saved.';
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
    message = 'Saved.';
  } catch (e) {
    message = e instanceof Error ? e.message : 'The origin was not saved.';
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
    message = 'Saved.';
  } catch (e) {
    message = e instanceof Error ? e.message : 'The origin was not removed.';
    await reload().catch(() => {});
  } finally {
    busy = false;
  }
}
</script>
<svelte:head><title>Staff & public access</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellAccessSettings">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>Staff access</h1>
      <p class="smrt-app-shell__sub">Choose what the people you have added and visitors without an account may do with each kind of record. Everything starts closed. Deleting always waits for you.</p>
    </div>
  </header>

  {#if rows.length === 0}
    <p class="smrt-app-shell__muted">Your app has nothing to share yet.</p>
  {:else}
    <div class="smrt-app-shell__card" data-smrt-part="panel">
      <table class="smrt-app-shell__table">
        <thead>
          <tr>
            <th scope="col">Records</th>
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
                <td colspan="3" class="smrt-app-shell__muted">Shares its table with another kind of record, so it cannot be shared.</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>

    <section class="smrt-app-shell__card" data-smrt-part="guest-panel" aria-labelledby="public-access-heading">
      <h2 id="public-access-heading">Public (guest) access</h2>
      <p class="smrt-app-shell__sub">
        Visitors without an account can never edit or delete records. Public submissions only write the fields you pick and never return existing records.
      </p>
      {#if !guestHosted}
        <p class="smrt-app-shell__muted" role="note" data-smrt-part="guest-hosting-note">
          Public guest access runs only on a hosted cloud workspace with PostgreSQL row-level security and a workspace domain. On this workspace, anonymous requests stay closed.
        </p>
      {/if}
      <table class="smrt-app-shell__table">
        <thead>
          <tr>
            <th scope="col">Records</th>
            <th scope="col">Visible to the public</th>
            <th scope="col">Accept public submissions</th>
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
                    aria-label="Visible to the public: {row.label}"
                    checked={row.guest.read}
                    disabled={busy}
                    onchange={(e) => toggleGuestRead(e.currentTarget, row.model, e.currentTarget.checked)}
                  />
                </td>
                <td>
                  <label>
                    <input
                      type="checkbox"
                      aria-label="Accept public submissions: {row.label}"
                      checked={row.guest.create}
                      disabled={busy || row.guest.fields.every((f) => !f.eligible)}
                      onchange={(e) => toggleGuestCreate(e.currentTarget, row.model, e.currentTarget.checked)}
                    />
                    Allow submissions
                  </label>
                  {#if row.guest.create}
                    <div data-smrt-part="guest-fields">
                      {#each row.guest.fields as field (field.name)}
                        <label>
                          <input
                            type="checkbox"
                            aria-label="Allow public field {field.label} on {row.label}"
                            checked={row.guest.allowedFields.includes(field.name)}
                            disabled={busy || !field.eligible || field.required}
                            onchange={(e) => toggleGuestField(e.currentTarget, row.model, field.name, e.currentTarget.checked)}
                          />
                          {field.label}{#if field.required} (required){:else if field.reason} ({field.reason}){/if}
                        </label>
                      {/each}
                    </div>
                  {/if}
                </td>
              {:else}
                <td colspan="2" class="smrt-app-shell__muted">{row.guest.reason ?? 'Cannot be shared publicly.'}</td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}

  <section class="smrt-app-shell__card" data-smrt-part="origins-panel" aria-labelledby="allowed-origins-heading">
    <h2 id="allowed-origins-heading">Allowed cross-site origins</h2>
    <p class="smrt-app-shell__sub">
      Exact website origins (such as <code>https://example.com</code>) allowed to read public records or submit public forms without a session cookie. Leave empty for same-origin only.
    </p>
    <form onsubmit={addOrigin}>
      <input
        type="text"
        aria-label="Add allowed origin"
        placeholder="https://example.com"
        bind:value={originDraft}
        disabled={busy}
      />
      <button type="submit" disabled={busy || !originDraft.trim()}>Add origin</button>
    </form>
    {#if allowedOrigins.length === 0}
      <p class="smrt-app-shell__muted">No external origins allowed (same-origin only).</p>
    {:else}
      <ul>
        {#each allowedOrigins as origin (origin)}
          <li>
            <code>{origin}</code>
            <button
              type="button"
              aria-label="Remove origin {origin}"
              disabled={busy}
              onclick={() => removeOrigin(origin)}
            >
              Remove
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <p role="status" aria-live="polite">{message}</p>
</div>
