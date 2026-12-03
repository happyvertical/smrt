/** Own service errors are localized only at the UI boundary; unknown host details stay literal. */
import type { MessagingProviderDefinition } from '../providers.js';
import { L } from './strings.js';

type Translate = (key: string, variables?: Record<string, unknown>) => string;
const messages: Record<string, string> = {
  'Messaging account belongs to another tenant.':
    L['messages.feedback.messaging_account_belongs_to_another_tenant'],
  'A messaging account provider cannot be changed in place.':
    L[
      'messages.feedback.a_messaging_account_provider_cannot_be_changed_in_place'
    ],
  'Change a mail account owner with MailAccessService.setOwner.':
    L[
      'messages.feedback.change_a_mail_account_owner_with_mailaccessservice_setowner'
    ],
  'A new mail account can only be owned by its creator.':
    L['messages.feedback.a_new_mail_account_can_only_be_owned_by_its_creator'],
  'Connecting a mailbox needs a signed-in user.':
    L['messages.feedback.connecting_a_mailbox_needs_a_signed_in_user'],
  'Messaging endpoint belongs to another tenant.':
    L['messages.feedback.messaging_endpoint_belongs_to_another_tenant'],
  'Messaging persona was not found in this tenant.':
    L['messages.feedback.messaging_persona_was_not_found_in_this_tenant'],
  'Messaging account was not found in this tenant.':
    L['messages.feedback.messaging_account_was_not_found_in_this_tenant'],
  'Messaging endpoint was not found in this tenant.':
    L['messages.feedback.messaging_endpoint_was_not_found_in_this_tenant'],
  'Messaging account provider is not available for outbound delivery.':
    L[
      'messages.feedback.messaging_account_provider_is_not_available_for_outbound_delivery'
    ],
  'Messaging account and endpoint channels do not match.':
    L['messages.feedback.messaging_account_and_endpoint_channels_do_not_match'],
  'Messaging route belongs to another tenant.':
    L['messages.feedback.messaging_route_belongs_to_another_tenant'],
  'Only the mail account owner can change this account.':
    L['messages.feedback.only_the_mail_account_owner_can_change_this_account'],
  'this provider cannot check a mailbox sign-in':
    L['messages.feedback.this_provider_cannot_check_a_mailbox_sign_in'],
  'The mail server did not accept this connection.':
    L['messages.feedback.the_mail_server_did_not_accept_this_connection'],
  'A tenant is required to connect a mailbox.':
    L['messages.feedback.a_tenant_is_required_to_connect_a_mailbox'],
  'Sign in before connecting a mailbox.':
    L['messages.feedback.sign_in_before_connecting_a_mailbox'],
  'This mailbox is already connected by someone else.':
    L['messages.feedback.this_mailbox_is_already_connected_by_someone_else'],
  'Mail account not found.': L['messages.feedback.mail_account_not_found'],
  'Draft not found.': L['messages.feedback.draft_not_found'],
  'Only an unsent draft can be changed.':
    L['messages.feedback.only_an_unsent_draft_can_be_changed'],
  'Message not found.': L['messages.feedback.message_not_found'],
};
const fieldMessages: Record<string, string> = {
  'is required in configuration':
    L['messages.feedback.field_is_required_in_the_connection_settings'],
  'is required in credentials':
    L['messages.feedback.field_is_required_in_the_credentials'],
  'is required in address':
    L['messages.feedback.field_is_required_in_the_destination_address'],
  'must be a finite number in configuration':
    L[
      'messages.feedback.field_must_be_a_finite_number_in_the_connection_settings'
    ],
  'must be a finite number in credentials':
    L['messages.feedback.field_must_be_a_finite_number_in_the_credentials'],
  'must be a finite number in address':
    L[
      'messages.feedback.field_must_be_a_finite_number_in_the_destination_address'
    ],
  'must be a boolean in configuration':
    L['messages.feedback.field_must_be_a_boolean_in_the_connection_settings'],
  'must be a boolean in credentials':
    L['messages.feedback.field_must_be_a_boolean_in_the_credentials'],
  'must be a boolean in address':
    L['messages.feedback.field_must_be_a_boolean_in_the_destination_address'],
  'must be a string in configuration':
    L['messages.feedback.field_must_be_a_string_in_the_connection_settings'],
  'must be a string in credentials':
    L['messages.feedback.field_must_be_a_string_in_the_credentials'],
  'must be a string in address':
    L['messages.feedback.field_must_be_a_string_in_the_destination_address'],
  'has an invalid option in configuration':
    L[
      'messages.feedback.field_has_an_invalid_option_in_the_connection_settings'
    ],
  'has an invalid option in credentials':
    L['messages.feedback.field_has_an_invalid_option_in_the_credentials'],
  'has an invalid option in address':
    L[
      'messages.feedback.field_has_an_invalid_option_in_the_destination_address'
    ],
};
export function messagingFeedback(
  text: string,
  t: Translate,
  provider?: MessagingProviderDefinition,
): string {
  const key = messages[text];
  if (key) return t(key);
  const match =
    /^(.+) (is required|must be a finite number|must be a boolean|must be a string|has an invalid option) in (configuration|credentials|address)\.$/.exec(
      text,
    );
  if (!match) return text;
  const field =
    provider &&
    [
      ...provider.configurationFields,
      ...provider.credentialFields,
      ...provider.endpointFields,
    ].find((field) => field.label === match[1]);
  const label = field?.labelKey ? t(field.labelKey) : match[1];
  return t(fieldMessages[match[2] + ' in ' + match[3]], { field: label });
}
