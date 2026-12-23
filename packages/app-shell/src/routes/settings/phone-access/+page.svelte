<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { Switch } from '@happyvertical/smrt-ui/forms';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { onMount, untrack } from 'svelte';
import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
import type {
  PhoneAccessProblem,
  PhoneAccessRefusalCode,
  PhoneAccessState,
} from '#lib/server/phone-access.js';
import { ApiError, api } from '#lib/ui/api.js';
import { createLocalizedFormat } from '#lib/ui/format.js';
import { qrModules, qrPath } from '#lib/ui/qr.js';
import { M as ShellM } from '../../../i18n/messages.js';
import type { PageProps } from './$types';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const format = $derived(createLocalizedFormat(shellT, shellI18n.locale));

const TAILNET_HELP =
  'https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/README.md#reach-the-desktop-over-your-own-tailnet';
/** While the code is shown: how soon a phone that just paired appears. */
const POLL_MS = 4_000;
/** A new code this long before the shown one stops working. */
const RENEW_MS = 45_000;

const problems = {
  settings_damaged: ShellM['app_shell.phone_access.problem_settings'],
  phones_damaged: ShellM['app_shell.phone_access.problem_phones'],
  identity_damaged: ShellM['app_shell.phone_access.problem_identity'],
  port_in_use: ShellM['app_shell.phone_access.problem_port'],
  start_failed: ShellM['app_shell.phone_access.problem_start'],
} satisfies Record<PhoneAccessProblem, string>;

const refusals = {
  invalid: ShellM['app_shell.phone_access.refused'],
  unavailable: ShellM['app_shell.phone_access.unavailable'],
  phone_access_off: ShellM['app_shell.phone_access.problem_start'],
  no_endpoint: ShellM['app_shell.phone_access.no_address'],
  tailnet_host_invalid: ShellM['app_shell.phone_access.tailnet_invalid'],
  relay_not_offered: ShellM['app_shell.phone_access.relay_not_offered'],
  phone_not_found: ShellM['app_shell.phone_access.phone_gone'],
  not_saved: ShellM['app_shell.phone_access.refused'],
} satisfies Record<PhoneAccessRefusalCode, string>;

type Relay = NonNullable<PhoneAccessState['relay']>;
const relayStates = {
  off: ShellM['app_shell.phone_access.relay_off'],
  connecting: ShellM['app_shell.phone_access.relay_connecting'],
  connected: ShellM['app_shell.phone_access.relay_connected'],
  waiting: ShellM['app_shell.phone_access.relay_waiting'],
  failed: ShellM['app_shell.phone_access.relay_failed'],
} satisfies Record<Exclude<Relay['state'], 'refused'>, string>;
const relayRefusals = {
  entitlement: ShellM['app_shell.phone_access.relay_refused_entitlement'],
  limit: ShellM['app_shell.phone_access.relay_refused_limit'],
  replaced: ShellM['app_shell.phone_access.relay_refused_replaced'],
  unauthorized: ShellM['app_shell.phone_access.relay_refused_unauthorized'],
} satisfies Record<Extract<Relay, { state: 'refused' }>['reason'], string>;

let { data }: PageProps = $props();
let phones: PhoneAccessState = $state(untrack(() => data));
let tailnetDraft = $state(untrack(() => data.tailnetHost ?? ''));
let tailnetError = $state('');
let message = $state('');
let failure = $state('');
let busy = $state(false);
let revoking: PhoneAccessState['phones'][number] | null = $state(null);
let revokeError = $state('');
/** Only the picture and its expiry are kept; the text is never displayed. */
let code: { path: string; size: number; expiresAt: number } | null =
  $state(null);
let codeError = $state('');
let codeRequest = 0;

const relayLine = (relay: Relay) =>
  shellT(
    relay.state === 'refused'
      ? relayRefusals[relay.reason]
      : relayStates[relay.state],
  );
const relayCanRetry = (relay: Relay) =>
  relay.state === 'waiting' ||
  relay.state === 'refused' ||
  relay.state === 'failed';
const said = (error: unknown) =>
  shellT(
    (error instanceof ApiError &&
      refusals[error.code as PhoneAccessRefusalCode]) ||
      ShellM['app_shell.phone_access.refused'],
  );

const path = '/api/shell/phone-access';
const call = async (to: string, method = 'GET', body?: unknown) =>
  (await api<PhoneAccessState>(to, { method, body, target: null })).data;

/** One owner action: its answer is the new state. True when it was done. */
async function act(run: () => Promise<PhoneAccessState>): Promise<boolean> {
  busy = true;
  message = '';
  failure = '';
  try {
    phones = await run();
    return true;
  } catch (error) {
    failure = said(error);
    return false;
  } finally {
    busy = false;
  }
}

async function turn(on: boolean) {
  if (await act(() => call(path, 'PUT', { enabled: on })))
    message = shellT(
      phones.running
        ? ShellM['app_shell.phone_access.now_on']
        : ShellM['app_shell.phone_access.now_off'],
    );
}

async function turnRelay(on: boolean) {
  await act(() => call(path, 'PUT', { relayEnabled: on }));
}

async function saveTailnet(event: SubmitEvent) {
  event.preventDefault();
  tailnetError = '';
  busy = true;
  message = '';
  failure = '';
  try {
    phones = await call(path, 'PUT', { tailnetHost: tailnetDraft });
    tailnetDraft = phones.tailnetHost ?? '';
    message = shellT(ShellM['app_shell.phone_access.saved']);
  } catch (error) {
    tailnetError = said(error);
  } finally {
    busy = false;
  }
}

async function revoke() {
  const phone = revoking;
  if (!phone) return;
  revokeError = '';
  busy = true;
  try {
    phones = await call(
      `${path}/phones/${encodeURIComponent(phone.id)}`,
      'DELETE',
    );
    message = shellT(ShellM['app_shell.phone_access.revoked'], {
      name: phone.name,
    });
    revoking = null;
  } catch (error) {
    revokeError = said(error);
    // Revoked elsewhere meanwhile: show what is true now.
    phones = await call(path).catch(() => phones);
  } finally {
    busy = false;
  }
}

async function newCode() {
  const request = ++codeRequest;
  try {
    const { data: made } = await api<{ ticket: string; expiresAt: string }>(
      `${path}/ticket`,
      { method: 'POST', target: null },
    );
    if (request !== codeRequest) return;
    const modules = qrModules(made.ticket);
    codeError = '';
    code = {
      path: qrPath(modules),
      size: modules.length,
      expiresAt: Date.parse(made.expiresAt),
    };
  } catch (error) {
    if (request !== codeRequest) return;
    code = null;
    codeError = said(error);
  }
}

// A code names the addresses of its moment and works once, so it is replaced
// when an address changes or a phone paired.
const codeKey = $derived(
  phones.running
    ? JSON.stringify([
        phones.lan,
        phones.tailnet,
        phones.relay?.state === 'connected',
        phones.phones.map(({ id }) => id),
      ])
    : '',
);
$effect(() => {
  if (codeKey) untrack(() => void newCode());
  else {
    codeRequest++;
    code = null;
    codeError = '';
  }
});

onMount(() => {
  const timer = setInterval(async () => {
    if (!phones.enabled || busy || document.hidden) return;
    const now = await call(path).catch(() => null);
    if (now && !busy) phones = now;
    if (phones.running && code && code.expiresAt - Date.now() < RENEW_MS)
      await newCode();
  }, POLL_MS);
  return () => clearInterval(timer);
});
</script>

<svelte:head><title>{shellT(ShellM['app_shell.phone_access.title'])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellPhoneAccessSettings">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>{shellT(ShellM['app_shell.phone_access.title'])}</h1>
      <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.phone_access.intro'])}</p>
    </div>
  </header>

  <section class="smrt-app-shell__card" data-smrt-part="switch">
    <Switch
      label={shellT(ShellM['app_shell.phone_access.switch'])}
      checked={phones.enabled}
      disabled={busy || (!phones.available && !phones.enabled)}
      onchange={(event) => turn(event.currentTarget.checked)}
    />
    {#if !phones.available}
      <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.phone_access.unavailable'])}</p>
    {/if}
    {#if phones.problem}
      <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" data-smrt-part="problem">
        {shellT(problems[phones.problem])}
      </p>
      {#if phones.enabled && phones.available}
        <Button variant="secondary" size="sm" disabled={busy} onclick={() => act(() => call(`${path}/retry`, 'POST'))}>
          {shellT(ShellM['app_shell.phone_access.retry'])}
        </Button>
      {/if}
    {/if}
    {#if failure}<p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{failure}</p>{/if}
  </section>

  {#if phones.running}
    <section class="smrt-app-shell__card" data-smrt-part="pair" aria-labelledby="phone-access-pair">
      <h2 id="phone-access-pair">{shellT(ShellM['app_shell.phone_access.pair_title'])}</h2>
      <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.phone_access.pair_help'])}</p>
      {#if code}
        <svg
          class="smrt-app-shell__qr"
          data-smrt-part="qr"
          role="img"
          aria-label={shellT(ShellM['app_shell.phone_access.qr_label'])}
          viewBox="-4 -4 {code.size + 8} {code.size + 8}"
          shape-rendering="crispEdges"
        >
          <rect x="-4" y="-4" width={code.size + 8} height={code.size + 8} fill="#fff" />
          <path d={code.path} fill="#000" />
        </svg>
      {:else if codeError}
        <p class="smrt-app-shell__alert smrt-app-shell__alert-warn">{codeError}</p>
        <Button variant="secondary" size="sm" onclick={newCode}>{shellT(ShellM['app_shell.phone_access.retry'])}</Button>
      {/if}
    </section>
  {/if}

  {#if phones.enabled}
    <section class="smrt-app-shell__card" data-smrt-part="ways" aria-labelledby="phone-access-ways">
      <h2 id="phone-access-ways">{shellT(ShellM['app_shell.phone_access.ways_title'])}</h2>
      <h3>{shellT(ShellM['app_shell.phone_access.home_title'])}</h3>
      {#if phones.lan.length > 0}
        <ul>{#each phones.lan as address (address)}<li><code>{address}</code></li>{/each}</ul>
      {:else}
        <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.phone_access.home_none'])}</p>
      {/if}

      <h3>{shellT(ShellM['app_shell.phone_access.tailnet_title'])}</h3>
      {#if phones.tailnet.length > 0}
        <ul>{#each phones.tailnet as address (address)}<li><code>{address}</code></li>{/each}</ul>
      {:else}
        <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.phone_access.tailnet_none'])}</p>
      {/if}
      <form class="smrt-app-shell__field" onsubmit={saveTailnet}>
        <label for="phone-access-tailnet">{shellT(ShellM['app_shell.phone_access.tailnet_label'])}</label>
        <input
          id="phone-access-tailnet"
          type="text"
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          aria-describedby="phone-access-tailnet-help{tailnetError ? ' phone-access-tailnet-error' : ''}"
          aria-invalid={tailnetError ? 'true' : undefined}
          bind:value={tailnetDraft}
          disabled={busy}
        />
        <p id="phone-access-tailnet-help" class="smrt-app-shell__muted">
          {shellT(ShellM['app_shell.phone_access.tailnet_help'])}
          <a href={TAILNET_HELP} target="_blank" rel="noreferrer">{shellT(ShellM['app_shell.phone_access.tailnet_link'])}</a>
        </p>
        {#if tailnetError}<p id="phone-access-tailnet-error" class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{tailnetError}</p>{/if}
        <Button type="submit" variant="secondary" size="sm" disabled={busy || tailnetDraft.trim() === (phones.tailnetHost ?? '')}>
          {shellT(ShellM['app_shell.phone_access.save'])}
        </Button>
      </form>

      {#if phones.relay}
        <h3>{shellT(ShellM['app_shell.phone_access.relay_title'])}</h3>
        <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.phone_access.relay_help'])}</p>
        <Switch
          label={shellT(ShellM['app_shell.phone_access.relay_switch'])}
          checked={phones.relay.enabled}
          disabled={busy}
          onchange={(event) => turnRelay(event.currentTarget.checked)}
        />
        {#if phones.relay.enabled}
          <p data-smrt-part="relay-state">{relayLine(phones.relay)}</p>
          {#if relayCanRetry(phones.relay)}
            <Button variant="secondary" size="sm" disabled={busy} onclick={() => act(() => call(`${path}/retry`, 'POST'))}>
              {shellT(ShellM['app_shell.phone_access.retry'])}
            </Button>
          {/if}
        {/if}
      {/if}
    </section>
  {/if}

  {#if phones.enabled || phones.phones.length > 0}
    <section class="smrt-app-shell__card" data-smrt-part="phones" aria-labelledby="phone-access-phones">
      <h2 id="phone-access-phones">{shellT(ShellM['app_shell.phone_access.phones_title'])}</h2>
      {#if phones.phones.length === 0}
        <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.phone_access.phones_none'])}</p>
      {:else}
        <div class="smrt-app-shell__tablewrap">
          <table class="smrt-app-shell__table">
            <thead>
              <tr>
                <th scope="col">{shellT(ShellM['app_shell.phone_access.phone'])}</th>
                <th scope="col">{shellT(ShellM['app_shell.phone_access.paired'])}</th>
                <th scope="col">{shellT(ShellM['app_shell.phone_access.last_seen'])}</th>
                <th scope="col"><span class="smrt-app-shell__sr">{shellT(ShellM['app_shell.phone_access.actions'])}</span></th>
              </tr>
            </thead>
            <tbody>
              {#each phones.phones as phone (phone.id)}
                <tr>
                  <th scope="row">{phone.name}</th>
                  <td>{format.timeAgo(phone.pairedAt)}</td>
                  <td>{phone.lastSeenAt ? format.timeAgo(phone.lastSeenAt) : shellT(ShellM['app_shell.phone_access.never'])}</td>
                  <td class="smrt-app-shell__row-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={shellT(ShellM['app_shell.phone_access.revoke_named'], { name: phone.name })}
                      disabled={busy}
                      onclick={() => {
                        revokeError = '';
                        revoking = phone;
                      }}
                    >
                      {shellT(ShellM['app_shell.phone_access.revoke'])}
                    </Button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  {/if}

  <p role="status" aria-live="polite">{message}</p>
</div>

<ConfirmDialog
  open={revoking !== null}
  title={shellT(ShellM['app_shell.phone_access.revoke_title'], { name: revoking?.name ?? '' })}
  confirmLabel={shellT(ShellM['app_shell.phone_access.revoke'])}
  danger
  {busy}
  error={revokeError}
  onconfirm={revoke}
  oncancel={() => {
    revoking = null;
  }}
>
  <p>{shellT(ShellM['app_shell.phone_access.revoke_body'])}</p>
</ConfirmDialog>

<style>
  .smrt-app-shell__qr {
    display: block;
    width: min(100%, 24rem);
    height: auto;
    margin-block-start: 0.75rem;
  }
  /* Below the page's own title, which the shell keeps small. */
  h2 {
    font-size: 1.125rem;
  }
  h3 {
    font-size: 1rem;
    margin-block-start: 1rem;
  }
  form > :global(button) {
    justify-self: start;
  }
  .smrt-app-shell__sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
