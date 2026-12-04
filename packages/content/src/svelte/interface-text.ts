/** Known framework enum chrome; unknown application values remain intact. */
const tokenKeys: Record<string, string> = {
  passed: 'content.token.passed',
  retracted: 'content.token.retracted',
  info: 'content.token.info',
  warning: 'content.token.warning',
  error: 'content.token.error',
  unclear: 'content.token.unclear',
  irrelevant: 'content.token.irrelevant',
  invalid: 'content.token.invalid',

  submitted: 'content.token.submitted',
  approved: 'content.token.approved',
  rejected: 'content.token.rejected',
  withdrawn: 'content.token.withdrawn',
  promoted: 'content.token.promoted',
  held: 'content.token.held',
  quarantined: 'content.token.quarantined',
  needs_changes: 'content.token.changes_requested',
  changes_requested: 'content.token.changes_requested',
  pending: 'content.token.pending',
  draft: 'content.token.draft',
  review: 'content.token.review',
  published: 'content.token.published',
  archived: 'content.token.archived',
  deleted: 'content.token.deleted',
  active: 'content.token.active',
  superseded: 'content.token.superseded',
  deprecated: 'content.token.deprecated',
  highlighted: 'content.token.highlighted',
  supported: 'content.token.supported',
  unsupported: 'content.token.unsupported',
  contradicted: 'content.token.contradicted',
  needs_review: 'content.token.needs_review',
  facts: 'content.token.facts',
  safety: 'content.token.safety',
  custom: 'content.token.custom',
  manual: 'content.token.manual',
  publication: 'content.token.publication',
  correction: 'content.token.correction',
  'auto-generated': 'content.token.auto_generated',
  accepted: 'content.token.accepted',
  flagged: 'content.token.flagged',
  failed: 'content.token.failed',
  missing: 'content.token.missing',
  stale: 'content.token.stale',
  waived: 'content.token.waived',
  satisfied: 'content.token.satisfied',
  standard: 'content.token.standard',
  trusted: 'content.token.trusted',
  blocked: 'content.token.blocked',
  email: 'content.token.email',
  web: 'content.token.web',
  supports: 'content.token.supports',
  referenced_in: 'content.token.referenced_in',
  contradicts: 'content.token.contradicts',
  related: 'content.token.related',
  article: 'content.token.article',
  document: 'content.token.document',
  mirror: 'content.token.mirror',
};
export function contentTokenText(
  value: string | null | undefined,
  translate: (key: string) => string,
): string {
  if (!value || !Object.hasOwn(tokenKeys, value)) return value ?? '';
  const translated = translate(tokenKeys[value]);
  return translated === tokenKeys[value] ? value : translated;
}
export interface ContentInterfaceMessage {
  key: string;
  variables: Record<string, string | number | undefined | null>;
  variableKeys?: Record<string, string>;
}
/** Keep message identity until render so in-flight notices follow locale changes. */
export function contentInterfaceMessage(
  key: string,
  variables: ContentInterfaceMessage['variables'] = {},
  variableKeys?: Record<string, string>,
): ContentInterfaceMessage {
  return { key, variables, ...(variableKeys ? { variableKeys } : {}) };
}
export function renderContentInterfaceMessage(
  value: string | ContentInterfaceMessage,
  translate: (
    key: string,
    variables?: ContentInterfaceMessage['variables'],
  ) => string,
): string {
  if (typeof value === 'string') return translate(value);
  const variables = { ...value.variables };
  for (const [name, key] of Object.entries(value.variableKeys ?? {}))
    variables[name] = translate(key);
  return translate(value.key, variables);
}

/** Keep an external error literal and translate a route-owned fallback at render time. */
export function contentInterfaceError(
  error: unknown,
  fallbackKey: string,
): string | ContentInterfaceMessage {
  return error instanceof Error && error.message
    ? error.message
    : contentInterfaceMessage(fallbackKey);
}

export function renderContentInterfaceError(
  error: string | ContentInterfaceMessage,
  translate: Parameters<typeof renderContentInterfaceMessage>[1],
): string {
  return typeof error === 'string'
    ? error
    : renderContentInterfaceMessage(error, translate);
}

const defaultKeys: Record<string, string> = {
  Type: 'content.descriptor.copy_1',
  Title: 'content.descriptor.copy_2',
  Author: 'content.descriptor.copy_3',
  Status: 'content.descriptor.copy_4',
  State: 'content.descriptor.copy_5',
  Publish: 'content.descriptor.copy_6',
  Updated: 'content.descriptor.copy_7',
  Site: 'content.descriptor.copy_8',
  Description: 'content.descriptor.copy_9',
  View: 'content.descriptor.copy_10',
  Edit: 'content.descriptor.copy_11',
  Delete: 'content.descriptor.copy_12',
  'Content id': 'content.descriptor.copy_13',
  Contents: 'content.descriptor.copy_14',
  'Move to trash': 'content.descriptor.copy_15',
  Restore: 'content.descriptor.copy_16',
  'Delete permanently': 'content.descriptor.copy_17',
  'What kind of piece this is, such as an article or a document.':
    'content.descriptor.copy_18',
  'The headline readers see.': 'content.descriptor.copy_19',
  'Who wrote this piece.': 'content.descriptor.copy_20',
  'Where the piece stands: draft, in review, published or archived.':
    'content.descriptor.copy_21',
  'The date the piece went out, or is due to go out.':
    'content.descriptor.copy_22',
  'Change list presentation': 'content.descriptor.copy_23',
  'Search contents': 'content.descriptor.copy_24',
  'Filter contents': 'content.descriptor.copy_25',
  'Sort contents': 'content.descriptor.copy_26',
  'Toggle column sorting': 'content.descriptor.copy_27',
  'Change page': 'content.descriptor.copy_28',
  'Change page size': 'content.descriptor.copy_29',
  'Replace the row selection': 'content.descriptor.copy_30',
  'Toggle one row selection': 'content.descriptor.copy_31',
  'Reset the list view': 'content.descriptor.copy_32',
  'Refresh contents': 'content.descriptor.copy_33',
  'Retry the content query': 'content.descriptor.copy_34',
  'Focus the list': 'content.descriptor.copy_35',
  'Scroll the list into view': 'content.descriptor.copy_36',
  'Highlight the list': 'content.descriptor.copy_37',
  'Mark draft': 'content.descriptor.copy_38',
  'Submit for review': 'content.descriptor.copy_39',
  Archive: 'content.descriptor.copy_40',
  'Automated review': 'content.descriptor.copy_41',
  'Format body': 'content.descriptor.copy_42',
  Categorize: 'content.descriptor.copy_43',
  'Optimize / complete': 'content.descriptor.copy_44',
};
export function contentDefaultText(
  value: string,
  translate?: (key: string) => string,
): string {
  if (!translate || !defaultKeys[value]) return value;
  const translated = translate(defaultKeys[value]);
  return translated === defaultKeys[value] ? value : translated;
}

const failureKeys: Record<string, string> = {
  'The content lifecycle request failed.': 'content.failure.copy_1',
  'The content lifecycle request could not be prepared.':
    'content.failure.copy_2',
  'The content lifecycle route returned invalid JSON.':
    'content.failure.copy_3',
  'The content lifecycle route returned an invalid result.':
    'content.failure.copy_4',
  'The lifecycle selection is invalid.': 'content.failure.copy_5',
  'The lifecycle preview expired and must be renewed.':
    'content.failure.copy_6',
  'The confirmed count no longer matches the lifecycle preview.':
    'content.failure.copy_7',
  'The background job failed.': 'content.failure.copy_8',
  'Only a failed content job can be retried.': 'content.failure.copy_9',
  'This content job attempt has already been retried.':
    'content.failure.copy_10',
  'No content job retry handler is configured.': 'content.failure.copy_11',
  'A content job retry must use a distinct job id.': 'content.failure.copy_12',
  'The content query was refused.': 'content.failure.copy_13',
  'The content query returned a body that is not a JSON object.':
    'content.failure.copy_14',
  preview_failed: 'content.failure.copy_15',
  apply_failed: 'content.failure.copy_16',
  idempotency_in_progress: 'content.failure.copy_17',
  stale_revision: 'content.failure.copy_18',
  invalid_or_expired_confirmation: 'content.failure.copy_19',
  confirmation_mismatch: 'content.failure.copy_20',
  confirmation_replayed: 'content.failure.copy_21',
  count_drifted: 'content.failure.copy_22',
  skipped: 'content.failure.copy_23',
  not_deleted: 'content.content_list.workflow_reason_not_deleted',
  already_deleted: 'content.failure.copy_25',
  no_changes: 'content.failure.copy_26',
  publish_readiness_failed:
    'content.content_list.workflow_reason_publish_readiness_failed',
  deleted: 'content.content_list.workflow_reason_deleted',
  already_draft: 'content.content_list.workflow_reason_already_draft',
  requires_draft: 'content.content_list.workflow_reason_requires_draft',
  invalid_status: 'content.content_list.workflow_reason_invalid_status',
  already_archived: 'content.content_list.workflow_reason_already_archived',
  governance_unavailable:
    'content.content_list.workflow_reason_governance_unavailable',
  review_policy_unavailable:
    'content.content_list.workflow_reason_review_policy_unavailable',
  review_kind_mismatch:
    'content.content_list.workflow_reason_review_kind_mismatch',
  handler_unavailable:
    'content.content_list.workflow_reason_handler_unavailable',
  requires_draft_or_review:
    'content.content_list.workflow_reason_requires_draft_or_review',
  not_found_or_denied:
    'content.content_list.workflow_reason_not_found_or_denied',
  row_revision_drifted:
    'content.content_list.workflow_reason_row_revision_drifted',
  permission_denied: 'content.content_list.workflow_reason_permission_denied',
  not_found: 'content.content_list.workflow_reason_not_found',
  stale_query_fingerprint:
    'content.content_list.workflow_reason_stale_query_fingerprint',
  matching_count_drifted:
    'content.content_list.workflow_reason_matching_count_drifted',
  limit_exceeded: 'content.content_list.workflow_reason_limit_exceeded',
  invalid_request: 'content.content_list.workflow_reason_invalid_request',
  invalid_payload: 'content.content_list.workflow_reason_invalid_payload',
  confirmation_required:
    'content.content_list.workflow_reason_confirmation_required',
  stale_preview: 'content.content_list.workflow_reason_stale_preview',
  denied: 'content.content_list.workflow_reason_denied',
  unknown_permission: 'content.content_list.workflow_reason_unknown_permission',
  execution_failed: 'content.content_list.workflow_reason_execution_failed',
  idempotency_conflict:
    'content.content_list.workflow_reason_idempotency_conflict',
  unknown: 'content.content_list.workflow_reason_unknown',
};
/** Translate only known framework failures; host/server explanatory text stays data. */
export function contentFailureText(
  value: string,
  translate: (key: string, variables?: Record<string, unknown>) => string,
): string {
  const [message, code] = value.split(/ (?=\(CONTENT_QUERY_[A-Z_]+\)$)/);
  const http =
    /^The content (query|lifecycle request) failed with HTTP (\d+)\.$/.exec(
      message,
    );
  const text = failureKeys[message]
    ? translate(failureKeys[message])
    : http
      ? translate(
          http[1] === 'query'
            ? 'content.failure.query_http'
            : 'content.failure.lifecycle_http',
          { status: http[2] },
        )
      : contentTokenText(message, translate);
  return code ? `${text} ${code}` : text;
}
