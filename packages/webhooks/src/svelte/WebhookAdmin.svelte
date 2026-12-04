<script lang="ts">
import { formatLocalizedNumber, useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Input } from '@happyvertical/smrt-ui/forms';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import type {
  WebhookDeliveryRecord,
  WebhookSubscriptionRecord,
} from '../types.js';
import { enumLabel, L } from './strings.js';

// Fixed reserved URL data for the endpoint placeholder.
const ENDPOINT_EXAMPLE_URL: `https://${string}.example/${string}` =
  'https://partner.example/webhooks';

interface Props {
  /** Safe subscription summaries for the authenticated administrator. */
  subscriptions: WebhookSubscriptionRecord[];
  /** Recent delivery outcomes without payloads, credentials, or lease tokens. */
  deliveries: WebhookDeliveryRecord[];
  /** Create a subscription through the host's authorized server endpoint. */
  onCreate: (input: {
    url: string;
    events: string[];
    models: string[];
    secret: string;
  }) => Promise<void>;
  /** Enable or pause the selected subscription through the authorized host. */
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  /** Retry a failed delivery after the host verifies administrator access. */
  onReplay: (id: string) => Promise<void>;
}
let { subscriptions, deliveries, onCreate, onToggle, onReplay }: Props =
  $props();
const uid = $props.id();
let url = $state('');
let events = $state('create,update,delete');
let models = $state('');
let secret = $state('');
let error = $state('');
let busy = $state(false);
const split = (value: string) =>
  value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
async function action(callback: () => Promise<void>) {
  if (busy) return;
  busy = true;
  error = '';
  try {
    await callback();
  } catch {
    error =
      L[
        'webhooks.ui.the_webhook_operation_could_not_be_completed_please_try_again'
      ];
  } finally {
    busy = false;
  }
}
async function submit() {
  await action(async () => {
    await onCreate({
      url,
      events: split(events),
      models: split(models),
      secret,
    });
    url = '';
    secret = '';
  });
}
</script>
<div class="smrt-webhook-admin__root" data-smrt-component="WebhookAdmin">
<Card>
  <section aria-labelledby={`${uid}-title`} aria-busy={busy}>
    <h2 id={`${uid}-title`} data-smrt-part="title">{t(L["webhooks.ui.outbound_webhooks"])}</h2>
    <form onsubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label for={`${uid}-url`}>{t(L["webhooks.ui.endpoint"])}</label>
      <Input id={`${uid}-url`} bind:value={url} type="url" required placeholder={ENDPOINT_EXAMPLE_URL} disabled={busy} />
      <label for={`${uid}-events`}>{t(L["webhooks.ui.events"])}</label>
      <Input id={`${uid}-events`} bind:value={events} disabled={busy} />
      <label for={`${uid}-models`}>{t(L["webhooks.ui.models"])}</label>
      <Input id={`${uid}-models`} bind:value={models} disabled={busy} />
      <p>{t(L["webhooks.ui.use_comma_separated_names_empty_filters_match_all_events_or_models"])}</p>
      <label for={`${uid}-secret`}>{t(L["webhooks.ui.signing_secret"])}</label>
      <Input id={`${uid}-secret`} bind:value={secret} type="password" required minlength={32} autocomplete="new-password" interaction={false} disabled={busy} />
      <Button type="submit" disabled={busy} loading={busy}>{t(L["webhooks.ui.add_subscription"])}</Button>
    </form>
    {#if error}<Alert variant="error">{t(error)}</Alert>{/if}
    <h3>{t(L["webhooks.ui.subscriptions"])}</h3>
    <ul data-smrt-part="list" aria-label={t(L["webhooks.ui.webhook_subscriptions"])}>
      {#each subscriptions as subscription (subscription.id)}
        <li><code>{subscription.url}</code>
          <Button disabled={busy} aria-label={t(L[subscription.enabled ? "webhooks.ui.disable_endpoint" : "webhooks.ui.enable_endpoint"], { url: subscription.url })} onclick={() => action(() => onToggle(subscription.id, !subscription.enabled))}>
            {subscription.enabled ? t(L["webhooks.ui.disable"]) : t(L["webhooks.ui.enable"])}
          </Button>
        </li>
      {:else}<li>{t(L["webhooks.ui.no_subscriptions_yet"])}</li>{/each}
    </ul>
    <h3>{t(L["webhooks.ui.delivery_log"])}</h3>
    <div class="smrt-webhook-admin__table-scroll" data-smrt-part="body">
      <table>
        <caption>{t(L["webhooks.ui.recent_webhook_deliveries"])}</caption>
        <thead data-smrt-part="header"><tr><th scope="col">{t(L["webhooks.ui.delivery"])}</th><th scope="col">{t(L["webhooks.ui.status"])}</th><th scope="col">{t(L["webhooks.ui.attempts"])}</th><th scope="col">{t(L["webhooks.ui.response"])}</th><th scope="col">{t(L["webhooks.ui.actions"])}</th></tr></thead>
        <tbody data-smrt-part="body">{#each deliveries as delivery (delivery.id)}
          <tr><td>{delivery.id}</td><td>{enumLabel(t, delivery.status, true)}</td><td>{formatLocalizedNumber(delivery.attempts, { locale: i18n.locale, fallback: String(delivery.attempts) })}</td><td>{delivery.responseStatus ?? '—'}</td><td>
            {#if delivery.status === 'failed'}<Button disabled={busy} onclick={() => action(() => onReplay(delivery.id))}>{t(L["webhooks.ui.retry_delivery"])}</Button>{/if}
          </td></tr>
        {:else}<tr><td colspan="5">{t(L["webhooks.ui.no_deliveries_yet"])}</td></tr>{/each}</tbody>
      </table>
    </div>
  </section>
</Card>
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-webhook-admin__root { min-inline-size: 0; }
  section { min-inline-size: 0; }
  form {
    display: grid;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  li {
    display: flex;
    gap: var(--smrt-spacing-2, 0.5rem);
    align-items: center;
    flex-wrap: wrap;
  }
  code {
    overflow-wrap: anywhere;
  }
  .smrt-webhook-admin__table-scroll {
    overflow-x: auto;
    max-inline-size: 100%;
  }
  table {
    width: 100%;
  }
  th, td {
    padding: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  table {
    text-align: start;
  }
}

</style>
