<!--
  PhoneAccessSettings: let the owner's phone reach the app on this computer.
  Off until the owner turns it on. The host renders the page's own heading.
-->
<script lang="ts">
import type {
  PhoneAccessProblem,
  PhoneAccessRefusalCode,
  PhoneAccessState,
} from '@happyvertical/smrt-types';
import { Alert, ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { Form, FormGroup, Input, Switch } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount, untrack } from 'svelte';
import { M } from '../../i18n/strings.local-services.js';
import { qrModules, qrPath } from './qr.js';
import ServiceNotice from './ServiceNotice.svelte';
import ServiceSection from './ServiceSection.svelte';
import { callService, ServiceError, serviceFormat } from './service-client.js';

const i18n = useI18n();
const { t } = i18n;
const format = $derived(
  serviceFormat(i18n.locale, t(M['ui.local_services.now'])),
);

const TAILNET_HELP =
  'https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/README.md#reach-the-desktop-over-your-own-tailnet';
/** While the code is shown: how soon a phone that just paired appears. */
const POLL_MS = 4_000;
/** A new code this long before the shown one stops working. */
const RENEW_MS = 45_000;

const problems = {
  settings_damaged: M['ui.phone_access.problem_settings'],
  phones_damaged: M['ui.phone_access.problem_phones'],
  identity_damaged: M['ui.phone_access.problem_identity'],
  port_in_use: M['ui.phone_access.problem_port'],
  start_failed: M['ui.phone_access.problem_start'],
} satisfies Record<PhoneAccessProblem, string>;

const refusals = {
  invalid: M['ui.phone_access.refused'],
  unavailable: M['ui.phone_access.unavailable'],
  phone_access_off: M['ui.phone_access.problem_start'],
  no_endpoint: M['ui.phone_access.no_address'],
  tailnet_host_invalid: M['ui.phone_access.tailnet_invalid'],
  relay_not_offered: M['ui.phone_access.relay_not_offered'],
  desktop_elsewhere: M['ui.phone_access.p_desktop_elsewhere'],
  too_many_desktops: M['ui.phone_access.p_too_many_desktops'],
  not_registered: M['ui.phone_access.p_not_registered'],
  phone_not_found: M['ui.phone_access.phone_gone'],
  not_saved: M['ui.phone_access.refused'],
} satisfies Record<PhoneAccessRefusalCode, string>;

type Relay = NonNullable<PhoneAccessState['relay']>;
const relayStates = {
  off: M['ui.phone_access.relay_off'],
  connecting: M['ui.phone_access.relay_connecting'],
  connected: M['ui.phone_access.relay_connected'],
  waiting: M['ui.phone_access.relay_waiting'],
  failed: M['ui.phone_access.relay_failed'],
} satisfies Record<Exclude<Relay['state'], 'refused'>, string>;
const relayRefusals = {
  entitlement: M['ui.phone_access.relay_refused_entitlement'],
  limit: M['ui.phone_access.relay_refused_limit'],
  replaced: M['ui.phone_access.relay_refused_replaced'],
  unauthorized: M['ui.phone_access.relay_refused_unauthorized'],
} satisfies Record<Extract<Relay, { state: 'refused' }>['reason'], string>;

let {
  initial,
  endpoint = '/api/shell/phone-access',
}: {
  /** Server-loaded state to show first; the panel then refreshes it. */
  initial: PhoneAccessState;
  /** Where the phone access routes are mounted. */
  endpoint?: string;
} = $props();
let phones: PhoneAccessState = $state(untrack(() => initial));
let tailnetDraft = $state(untrack(() => initial.tailnetHost ?? ''));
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
  t(
    relay.state === 'refused'
      ? relayRefusals[relay.reason]
      : relayStates[relay.state],
  );
const relayCanRetry = (relay: Relay) =>
  relay.state === 'waiting' ||
  relay.state === 'refused' ||
  relay.state === 'failed';
const said = (error: unknown) =>
  t(
    (error instanceof ServiceError &&
      refusals[error.code as PhoneAccessRefusalCode]) ||
      M['ui.phone_access.refused'],
  );

const call = (to = '', method = 'GET', body?: unknown) =>
  callService<PhoneAccessState>(`${endpoint}${to}`, method, body);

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
  if (await act(() => call('', 'PUT', { enabled: on })))
    message = t(
      phones.running
        ? M['ui.phone_access.now_on']
        : M['ui.phone_access.now_off'],
    );
}

async function turnRelay(on: boolean) {
  await act(() => call('', 'PUT', { relayEnabled: on }));
}

async function saveTailnet(event: SubmitEvent) {
  event.preventDefault();
  tailnetError = '';
  busy = true;
  message = '';
  failure = '';
  try {
    phones = await call('', 'PUT', { tailnetHost: tailnetDraft });
    tailnetDraft = phones.tailnetHost ?? '';
    message = t(M['ui.phone_access.saved']);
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
    phones = await call(`/phones/${encodeURIComponent(phone.id)}`, 'DELETE');
    message = t(M['ui.phone_access.revoked'], {
      name: phone.name,
    });
    revoking = null;
  } catch (error) {
    revokeError = said(error);
    // Revoked elsewhere meanwhile: show what is true now.
    phones = await call().catch(() => phones);
  } finally {
    busy = false;
  }
}

async function newCode() {
  const request = ++codeRequest;
  try {
    const made = await callService<{ ticket: string; expiresAt: string }>(
      `${endpoint}/ticket`,
      'POST',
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
    const now = await call().catch(() => null);
    if (now && !busy) phones = now;
    if (phones.running && code && code.expiresAt - Date.now() < RENEW_MS)
      await newCode();
  }, POLL_MS);
  return () => clearInterval(timer);
});
</script>

<div class="smrt-phone-access-settings__root" data-smrt-component="PhoneAccessSettings">
  <ServiceSection part="switch">
    <Switch
      label={t(M['ui.phone_access.switch'])}
      checked={phones.enabled}
      disabled={busy || (!phones.available && !phones.enabled)}
      onchange={(event) => turn(event.currentTarget.checked)}
    />
    {#if !phones.available}
      <ServiceNotice>{t(M['ui.phone_access.unavailable'])}</ServiceNotice>
    {/if}
    {#if phones.problem}
      <ServiceNotice part="problem" warning>
        {t(problems[phones.problem])}
      </ServiceNotice>
      {#if phones.enabled && phones.available}
        <Button variant="secondary" size="sm" disabled={busy} onclick={() => act(() => call('/retry', 'POST'))}>
          {t(M['ui.phone_access.retry'])}
        </Button>
      {/if}
    {/if}
    {#if failure}<Alert variant="error">{failure}</Alert>{/if}
  </ServiceSection>

  {#if phones.running}
    <ServiceSection part="pair" id="phone-access-pair" title={t(M['ui.phone_access.pair_title'])}>
      <ServiceNotice>{t(M['ui.phone_access.pair_help'])}</ServiceNotice>
      {#if code}
        <svg
          class="smrt-phone-access-settings__qr"
          data-smrt-part="qr"
          role="img"
          aria-label={t(M['ui.phone_access.qr_label'])}
          viewBox="-4 -4 {code.size + 8} {code.size + 8}"
          shape-rendering="crispEdges"
        >
          <rect x="-4" y="-4" width={code.size + 8} height={code.size + 8} fill="#fff" />
          <path d={code.path} fill="#000" />
        </svg>
      {:else if codeError}
        <ServiceNotice warning>{codeError}</ServiceNotice>
        <Button variant="secondary" size="sm" onclick={newCode}>{t(M['ui.phone_access.retry'])}</Button>
      {/if}
    </ServiceSection>
  {/if}

  {#if phones.enabled}
    <ServiceSection part="ways" id="phone-access-ways" title={t(M['ui.phone_access.ways_title'])}>
      <h3>{t(M['ui.phone_access.home_title'])}</h3>
      {#if phones.lan.length > 0}
        <ul>{#each phones.lan as address (address)}<li><code>{address}</code></li>{/each}</ul>
      {:else}
        <ServiceNotice>{t(M['ui.phone_access.home_none'])}</ServiceNotice>
      {/if}

      <h3>{t(M['ui.phone_access.tailnet_title'])}</h3>
      {#if phones.tailnet.length > 0}
        <ul>{#each phones.tailnet as address (address)}<li><code>{address}</code></li>{/each}</ul>
      {:else}
        <ServiceNotice>{t(M['ui.phone_access.tailnet_none'])}</ServiceNotice>
      {/if}
      <Form onsubmit={saveTailnet}>
        <FormGroup
          id="phone-access-tailnet"
          label={t(M['ui.phone_access.tailnet_label'])}
          hint={t(M['ui.phone_access.tailnet_help'])}
          error={tailnetError}
        >
          <Input type="text" autocomplete="off" autocapitalize="none" spellcheck="false" bind:value={tailnetDraft} disabled={busy} />
        </FormGroup>
        <a href={TAILNET_HELP} target="_blank" rel="noreferrer">{t(M['ui.phone_access.tailnet_link'])}</a>
        <Button type="submit" variant="secondary" size="sm" disabled={busy || tailnetDraft.trim() === (phones.tailnetHost ?? '')}>
          {t(M['ui.phone_access.save'])}
        </Button>
      </Form>

      {#if phones.relay}
        <h3>{t(M['ui.phone_access.relay_title'])}</h3>
        <ServiceNotice>{t(M['ui.phone_access.relay_help'])}</ServiceNotice>
        <Switch
          label={t(M['ui.phone_access.relay_switch'])}
          checked={phones.relay.enabled}
          disabled={busy}
          onchange={(event) => turnRelay(event.currentTarget.checked)}
        />
        {#if phones.relay.enabled}
          <p data-smrt-part="relay-state">{relayLine(phones.relay)}</p>
          {#if relayCanRetry(phones.relay)}
            <Button variant="secondary" size="sm" disabled={busy} onclick={() => act(() => call('/retry', 'POST'))}>
              {t(M['ui.phone_access.retry'])}
            </Button>
          {/if}
        {/if}
      {/if}
    </ServiceSection>
  {/if}

  {#if phones.enabled || phones.phones.length > 0}
    <ServiceSection part="phones" id="phone-access-phones" title={t(M['ui.phone_access.phones_title'])}>
      {#if phones.phones.length === 0}
        <ServiceNotice>{t(M['ui.phone_access.phones_none'])}</ServiceNotice>
      {:else}
        <div class="smrt-phone-access-settings__phones">
          <table>
            <thead>
              <tr>
                <th scope="col">{t(M['ui.phone_access.phone'])}</th>
                <th scope="col">{t(M['ui.phone_access.paired'])}</th>
                <th scope="col">{t(M['ui.phone_access.last_seen'])}</th>
                <th scope="col">{t(M['ui.phone_access.actions'])}</th>
              </tr>
            </thead>
            <tbody>
              {#each phones.phones as phone (phone.id)}
                <tr>
                  <th scope="row">{phone.name}</th>
                  <td>{format.timeAgo(phone.pairedAt)}</td>
                  <td>{phone.lastSeenAt ? format.timeAgo(phone.lastSeenAt) : t(M['ui.phone_access.never'])}</td>
                  <td>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t(M['ui.phone_access.revoke_named'], { name: phone.name })}
                      disabled={busy}
                      onclick={() => {
                        revokeError = '';
                        revoking = phone;
                      }}
                    >
                      {t(M['ui.phone_access.revoke'])}
                    </Button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </ServiceSection>
  {/if}

  <p role="status" aria-live="polite">{message}</p>
</div>

{#snippet confirmation()}
  {t(M['ui.phone_access.revoke_body'])}
  {#if revokeError}<Alert variant="error">{revokeError}</Alert>{/if}
{/snippet}

<ConfirmDialog
  open={revoking !== null}
  title={t(M['ui.phone_access.revoke_title'], { name: revoking?.name ?? '' })}
  confirmLabel={t(M['ui.phone_access.revoke'])}
  message={confirmation}
  destructive
  loading={busy}
  onconfirm={revoke}
  oncancel={() => {
    revoking = null;
  }}
/>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-phone-access-settings__root {
    display: grid;
    gap: var(--smrt-spacing-lg);
  }
  .smrt-phone-access-settings__qr {
    display: block;
    inline-size: min(100%, 24rem);
    block-size: auto;
  }
  .smrt-phone-access-settings__phones {
    inline-size: 100%;
    overflow-x: auto;
  }
  .smrt-phone-access-settings__phones table {
    inline-size: 100%;
  }
  .smrt-phone-access-settings__phones th,
  .smrt-phone-access-settings__phones td {
    padding: var(--smrt-spacing-sm);
  }
}

@layer smrt.theme {
  .smrt-phone-access-settings__root h3 {
    font-size: var(--smrt-typography-title-small-size);
  }
  .smrt-phone-access-settings__phones table {
    border-collapse: collapse;
  }
  .smrt-phone-access-settings__phones th,
  .smrt-phone-access-settings__phones td {
    text-align: start;
  }
  .smrt-phone-access-settings__phones tbody tr {
    border-block-start: var(--smrt-hairline);
  }
}
</style>
