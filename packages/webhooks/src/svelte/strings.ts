import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'webhooks.ui.endpoint_example': 'https://partner.example/webhooks',
  'webhooks.ui.value_cancelled': 'Cancelled',
  'webhooks.ui.value_retrying': 'Retrying',
  'webhooks.ui.outbound_webhooks': 'Outbound webhooks',
  'webhooks.ui.endpoint': 'Endpoint',
  'webhooks.ui.events': 'Events',
  'webhooks.ui.models': 'Models',
  'webhooks.ui.use_comma_separated_names_empty_filters_match_all_events_or_models':
    'Use comma-separated names. Empty filters match all events or models.',
  'webhooks.ui.signing_secret': 'Signing secret',
  'webhooks.ui.add_subscription': 'Add subscription',
  'webhooks.ui.subscriptions': 'Subscriptions',
  'webhooks.ui.webhook_subscriptions': 'Webhook subscriptions',
  'webhooks.ui.no_subscriptions_yet': 'No subscriptions yet.',
  'webhooks.ui.delivery_log': 'Delivery log',
  'webhooks.ui.recent_webhook_deliveries': 'Recent webhook deliveries',
  'webhooks.ui.delivery': 'Delivery',
  'webhooks.ui.status': 'Status',
  'webhooks.ui.attempts': 'Attempts',
  'webhooks.ui.response': 'Response',
  'webhooks.ui.actions': 'Actions',
  'webhooks.ui.retry_delivery': 'Retry delivery',
  'webhooks.ui.no_deliveries_yet': 'No deliveries yet.',
  'webhooks.ui.disable': 'Disable',
  'webhooks.ui.enable': 'Enable',
  'webhooks.ui.the_webhook_operation_could_not_be_completed_please_try_again':
    'The webhook operation could not be completed. Please try again.',
  'webhooks.ui.value_pending': 'Pending',
  'webhooks.ui.value_delivering': 'Delivering',
  'webhooks.ui.value_delivered': 'Delivered',
  'webhooks.ui.value_failed': 'Failed',
  'webhooks.ui.value_other': 'Unknown',
  'webhooks.ui.disable_endpoint': 'Disable {url}',
  'webhooks.ui.enable_endpoint': 'Enable {url}',
});
/** Presentation only: wire enums and host record text are never rewritten. */
export function enumLabel(
  t: (key: string) => string,
  value: string | null | undefined,
  preserveUnknown = false,
): string {
  const keys: Record<string, string> = {
    cancelled: 'webhooks.ui.value_cancelled',
    retrying: 'webhooks.ui.value_retrying',
    pending: 'webhooks.ui.value_pending',
    delivering: 'webhooks.ui.value_delivering',
    delivered: 'webhooks.ui.value_delivered',
    failed: 'webhooks.ui.value_failed',
  };
  if (preserveUnknown && value != null && !Object.hasOwn(keys, value))
    return value;
  return t(
    (Object.hasOwn(keys, value ?? '') ? keys[value ?? ''] : undefined) ??
      L['webhooks.ui.value_other'],
  );
}
