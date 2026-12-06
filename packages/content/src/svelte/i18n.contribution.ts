import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  // ArticleList
  'content.article_list.aria_label': 'Articles',

  // ContentContributionForm
  'content.contribution_form.heading': 'Submit a contribution',
  'content.contribution_form.contribution_type': 'Contribution type',
  'content.contribution_form.attach_files': 'Attach files',

  // ContentContributionInbox
  'content.contribution_inbox.heading': 'Contribution inbox',
  'content.contribution_inbox.intro':
    'Review held submissions, request changes, or promote them into editorial content.',
  'content.contribution_inbox.promoted_content': 'Promoted content',
  'content.contribution_inbox.intake_decision': 'Intake decision',
  'content.contribution_inbox.editorial_note': 'Editorial note',
  'content.contribution_inbox.promote_to': 'Promote to',
  'content.contribution_inbox.request_changes': 'Request changes',

  // ContentContributionPortal
  'content.contribution_portal.heading': 'Your contributions',
  'content.contribution_portal.intro':
    'Track the status of your submissions and follow up when editors request changes.',
  'content.contribution_portal.editor_notes': 'Editor notes',
  'content.contribution_portal.withdraw_submission': 'Withdraw submission',

  // ContentContributionTypeManager
  'content.contribution_type_manager.heading': 'Contribution types',
  'content.contribution_type_manager.intro':
    'Configure what contributors can send, where it promotes, and which intake rules apply.',
  'content.contribution_type_manager.add_type': 'Add type',
  'content.contribution_type_manager.allow_text': 'Allow text',
  'content.contribution_type_manager.allow_files': 'Allow files',
  'content.contribution_type_manager.allow_empty_text': 'Allow empty text',
  'content.contribution_type_manager.promotion_content_type':
    'Promotion content type',
  'content.contribution_type_manager.promotion_variant': 'Promotion variant',
  'content.contribution_type_manager.promotion_status': 'Promotion status',
  'content.contribution_type_manager.auto_promote_trusted':
    'Auto-promote trusted',
  'content.contribution_type_manager.create_assets_on_promotion':
    'Create assets on promotion',
  'content.contribution_type_manager.trusted_contributors_only':
    'Trusted contributors only',
  'content.contribution_type_manager.max_files': 'Max files',
  'content.contribution_type_manager.max_total_bytes': 'Max total bytes',
  'content.contribution_type_manager.allowed_mime_patterns':
    'Allowed MIME patterns',
  'content.contribution_type_manager.allowed_mime_patterns_placeholder':
    'image/*, video/mp4',
  'content.contribution_type_manager.blocked_mime_patterns':
    'Blocked MIME patterns',
  'content.contribution_type_manager.quarantine_mime_patterns':
    'Quarantine MIME patterns',
  'content.contribution_type_manager.blocked_text_patterns':
    'Blocked text patterns',
  'content.contribution_type_manager.quarantine_text_patterns':
    'Quarantine text patterns',
  'content.contribution_type_manager.save_type': 'Save type',

  // ContentContributorManager
  'content.contributor_manager.intro':
    'Manage contributor trust levels for intake queue bypass and moderation.',
  'content.contributor_manager.add_contributor': 'Add contributor',
  'content.contributor_manager.trust_level': 'Trust level',
  'content.contributor_manager.save_contributor': 'Save contributor',

  // ContentList
  'content.content_list.search_placeholder': 'Search contents...',
  'content.content_list.search_label': 'Search contents',
  'content.content_list.all_types': 'All Types',
  'content.content_list.all_statuses': 'All Statuses',
  'content.content_list.filter_type': 'Filter by type',
  'content.content_list.filter_status': 'Filter by status',
  'content.content_list.type_generic': 'Content',
  'content.content_list.filter_operator_equals': 'Equals {value}',
  'content.content_list.filter_operator_not_equals': 'Does not equal {value}',
  'content.content_list.filter_operator_contains': 'Contains {value}',
  'content.content_list.filter_operator_not_contains':
    'Does not contain {value}',
  'content.content_list.filter_operator_starts_with': 'Starts with {value}',
  'content.content_list.filter_operator_ends_with': 'Ends with {value}',
  'content.content_list.filter_operator_in': 'Is one of {value}',
  'content.content_list.filter_operator_not_in': 'Is none of {value}',
  'content.content_list.filter_operator_greater_than':
    'Is greater than {value}',
  'content.content_list.filter_operator_at_least': 'Is at least {value}',
  'content.content_list.filter_operator_less_than': 'Is less than {value}',
  'content.content_list.filter_operator_at_most': 'Is at most {value}',
  'content.content_list.filter_operator_is_null': 'Is null',
  'content.content_list.filter_operator_is_not_null': 'Is not null',
  'content.content_list.type_articles': 'Articles',
  'content.content_list.type_documents': 'Documents',
  'content.content_list.type_mirrors': 'Mirrors',
  'content.content_list.status_published': 'Published',
  'content.content_list.status_draft': 'Draft',
  'content.content_list.status_review': 'In review',
  'content.content_list.status_archived': 'Archived',
  'content.content_list.view_mode': 'View mode',
  'content.content_list.table_caption': 'Contents',
  'content.content_list.column_type': 'Type',
  'content.content_list.column_title': 'Title',
  'content.content_list.column_author': 'Author',
  'content.content_list.column_status': 'Status',
  'content.content_list.column_state': 'State',
  'content.content_list.column_publish': 'Publish',
  'content.content_list.column_updated': 'Updated',
  'content.content_list.column_site': 'Site',
  'content.content_list.actions_column': 'Actions',
  'content.content_list.select_all': 'Select all contents on this page',
  'content.content_list.select_row': 'Select {title}',
  'content.content_list.deselect_row': 'Deselect {title}',
  'content.content_list.row_not_selectable':
    'This content has no stable id and cannot be selected.',
  'content.content_list.selection_count': '{count} selected',
  'content.content_list.clear_selection': 'Clear selection',
  'content.content_list.loading': 'Loading contents...',
  'content.content_list.refreshing': 'Refreshing contents...',
  'content.content_list.refresh': 'Refresh',
  'content.content_list.offline': 'Offline — showing saved content.',
  'content.content_list.stale': 'Showing saved content while it refreshes.',
  'content.content_list.last_updated': 'Last updated {time}',
  'content.content_list.refresh_error_title':
    'The latest refresh failed — saved content is still shown',
  'content.content_list.row_pending':
    'A background workflow is already running for this content.',
  'content.content_list.jobs': 'Background workflows',
  'content.content_list.job_identity': 'Job {id}',
  'content.content_list.job_queued': 'Queued',
  'content.content_list.job_running': 'Running',
  'content.content_list.job_succeeded': 'Completed',
  'content.content_list.job_failed': 'Failed',
  'content.content_list.job_progress': '{completed} of {total} completed',
  'content.content_list.retry_job': 'Retry job',
  'content.content_list.check_job': 'Check job',
  'content.content_list.select_all_matching': 'Select all {count} matching',
  'content.content_list.bulk_workflows': 'Bulk content workflows',
  'content.content_list.bulk_workflow': 'Bulk workflow',
  'content.content_list.category_path': 'Category path',
  'content.content_list.restore_status': 'Restore status',
  'content.content_list.body_format': 'Body format',
  'content.content_list.review_kind': 'Review kind',
  'content.content_list.default_review_kind': 'Default review kind',
  'content.content_list.review_policy_key': 'Review policy key',
  'content.content_list.policy_key_optional': 'Policy key (optional)',
  'content.content_list.optimization_instructions': 'Optimization instructions',
  'content.content_list.optimization_instructions_optional':
    'Optimization instructions (optional)',
  'content.content_list.job_queued_progress':
    'Job {id} queued. Progress is available from the job runner.',
  'content.content_list.workflow_move_to_trash': 'Move to trash',
  'content.content_list.workflow_mark_draft': 'Mark draft',
  'content.content_list.workflow_submit_review': 'Submit for review',
  'content.content_list.workflow_publish': 'Publish',
  'content.content_list.workflow_archive': 'Archive',
  'content.content_list.workflow_restore': 'Restore',
  'content.content_list.workflow_automated_review': 'Automated review',
  'content.content_list.workflow_format_body': 'Format body',
  'content.content_list.workflow_categorize': 'Categorize',
  'content.content_list.workflow_optimize': 'Optimize / complete',
  'content.content_list.workflow_result_background':
    '{accepted} queued for background processing; results pending',
  'content.content_list.workflow_result_summary':
    '{accepted} accepted, {skipped} skipped, {failed} failed',
  'content.content_list.workflow_incomplete_outcomes':
    'The workflow returned incomplete row outcomes; the selection was preserved.',
  'content.content_list.workflow_preview_scope': 'Resolved scope: {scope}.',
  'content.content_list.workflow_preview_count_one':
    '{count} matching content item.',
  'content.content_list.workflow_preview_count_many':
    '{count} matching content items.',
  'content.content_list.workflow_preview_examples': 'Examples: {labels}.',
  'content.content_list.workflow_preview_ineligible_count':
    '{count} currently ineligible.',
  'content.content_list.workflow_preview_ineligible': 'Ineligible: {items}.',
  'content.content_list.workflow_consequence_trash':
    'Content leaves active views and becomes restorable from trash.',
  'content.content_list.workflow_consequence_unpublished':
    'Published content is no longer public.',
  'content.content_list.workflow_consequence_review_queue':
    'Content enters the review queue.',
  'content.content_list.workflow_consequence_published':
    'Content becomes public and may create a publication snapshot.',
  'content.content_list.workflow_consequence_leave_trash':
    'Content leaves trash.',
  'content.content_list.workflow_consequence_restore_published':
    'Publishing makes content public.',
  'content.content_list.workflow_consequence_review_result':
    'Creates a review result and may create a review version.',
  'content.content_list.workflow_consequence_body_change':
    'The persisted content body may change.',
  'content.content_list.workflow_consequence_category_change':
    'The content category changes.',
  'content.content_list.workflow_consequence_fields_change':
    'Content fields may be revised or completed.',
  'content.content_list.workflow_consequence_unknown':
    'Review the workflow details before continuing.',
  'content.content_list.workflow_reason_not_deleted': 'not deleted',
  'content.content_list.workflow_reason_publish_readiness_failed':
    'publication requirements were not met',
  'content.content_list.workflow_reason_deleted': 'deleted',
  'content.content_list.workflow_reason_already_draft': 'already a draft',
  'content.content_list.workflow_reason_requires_draft': 'requires a draft',
  'content.content_list.workflow_reason_invalid_status': 'invalid status',
  'content.content_list.workflow_reason_already_archived': 'already archived',
  'content.content_list.workflow_reason_governance_unavailable':
    'content governance is unavailable',
  'content.content_list.workflow_reason_review_policy_unavailable':
    'review policy is unavailable',
  'content.content_list.workflow_reason_review_kind_mismatch':
    'review kind does not match the policy',
  'content.content_list.workflow_reason_handler_unavailable':
    'the workflow handler is unavailable',
  'content.content_list.workflow_reason_requires_draft_or_review':
    'requires draft or review status',
  'content.content_list.workflow_reason_not_found_or_denied':
    'not found or access denied',
  'content.content_list.workflow_reason_row_revision_drifted':
    'content changed after selection',
  'content.content_list.workflow_reason_permission_denied': 'access denied',
  'content.content_list.workflow_reason_not_found': 'not found',
  'content.content_list.workflow_reason_stale_query_fingerprint':
    'the selected query is no longer current',
  'content.content_list.workflow_reason_matching_count_drifted':
    'the number of matching items changed',
  'content.content_list.workflow_reason_limit_exceeded':
    'the selection exceeds the workflow limit',
  'content.content_list.workflow_reason_invalid_request': 'invalid request',
  'content.content_list.workflow_reason_invalid_payload': 'invalid input',
  'content.content_list.workflow_reason_confirmation_required':
    'confirmation is required',
  'content.content_list.workflow_reason_stale_preview':
    'the preview is no longer current',
  'content.content_list.workflow_reason_denied': 'access denied',
  'content.content_list.workflow_reason_unknown_permission':
    'the required permission is unavailable',
  'content.content_list.workflow_reason_execution_failed':
    'workflow execution failed',
  'content.content_list.workflow_reason_idempotency_conflict':
    'this request conflicts with an earlier attempt',
  'content.content_list.workflow_reason_unknown': 'not eligible',
  'content.content_list.workflow_transport_network_failure':
    'The content workflow request could not be completed.',
  'content.content_list.workflow_transport_invalid_json':
    'The content workflow returned an unreadable response.',
  'content.content_list.workflow_transport_http_error':
    'The content workflow request failed (HTTP {status}).',
  'content.content_list.workflow_transport_invalid_result':
    'The content workflow returned an invalid result.',
  'content.content_list.workflow_transport_invalid_job_status':
    'The content workflow returned an invalid job status.',
  'content.content_list.workflow_transport_invalid_job_result':
    'The content workflow returned an invalid job result.',
  'content.content_list.workflow_preview_mismatch':
    'The workflow response did not match the preview request.',
  'content.content_list.workflow_preview_failed': 'Preview failed.',
  'content.content_list.workflow_selection_changed':
    'The selection or query changed. Preview the workflow again.',
  'content.content_list.workflow_apply_mismatch':
    'The workflow response did not match the apply request.',
  'content.content_list.workflow_changed_applying':
    'The selection or workflow changed while applying; its result was not applied.',
  'content.content_list.workflow_failed': 'Workflow failed.',
  'content.content_list.workflow_changed_checking_job':
    'The selection or workflow changed while checking the job; its result was not applied.',
  'content.content_list.workflow_job_still': 'Job {id} is still {status}.',
  'content.content_list.workflow_job_missing_result':
    'Job {id} completed without an action result; check the job runner before retrying.',
  'content.content_list.workflow_job_wrong_workflow':
    'Job {id} returned a result for another workflow.',
  'content.content_list.workflow_job_failed': 'Job {id} failed.',
  'content.content_list.workflow_job_status': 'Job {id} {status}.',
  'content.content_list.workflow_scope_explicit_ids': 'explicit-ids',
  'content.content_list.workflow_scope_current_page': 'current-page',
  'content.content_list.workflow_scope_all_matching': 'all-matching',
  'content.content_list.workflow_status_cancelled': 'Cancelled',
  'content.content_list.workflow_draft': 'Draft',
  'content.content_list.workflow_review': 'Review',
  'content.content_list.workflow_published': 'Published',
  'content.content_list.workflow_markdown': 'Markdown',
  'content.content_list.workflow_html': 'HTML',
  'content.content_list.workflow_facts': 'Facts',
  'content.content_list.workflow_safety': 'Safety',
  'content.content_list.workflow_custom': 'Custom',
  'content.content_list.workflow_working': 'Working…',
  'content.content_list.workflow_job_queued': 'Job queued',
  'content.content_list.workflow_preview': 'Preview workflow',
  'content.content_list.workflow_confirm': 'Confirm {workflow}',
  'content.content_list.workflow_applying': 'Applying…',
  'content.content_list.workflow_apply': 'Apply workflow',
  'content.content_list.workflow_noun': 'workflow',
  'content.content_list.pagination': 'Content pages',
  'content.content_list.error_title': 'Contents could not be loaded',
  'content.content_list.retry': 'Retry',
  'content.content_list.grid_view': 'Grid View',
  'content.content_list.detailed_list': 'Detailed List',
  'content.content_list.compact_list': 'Compact List',
  'content.content_list.add_content': 'Add Content',
  'content.content_list.empty': 'No contents match your filters.',
  'content.content_list.trash_empty': 'Trash is empty.',
  'content.content_list.lifecycle_actions': 'Content lifecycle actions',
  'content.content_list.trash_actions': 'Trash actions',
  'content.content_list.move_selected_to_trash': 'Move selected to trash',
  'content.content_list.restore_destination': 'Restore destination',
  'content.content_list.restore_as_draft': 'Restore as draft',
  'content.content_list.restore_for_review': 'Restore for review',
  'content.content_list.restore_and_publish': 'Restore and publish',
  'content.content_list.restore_selected': 'Restore selected',
  'content.content_list.delete_selected_permanently':
    'Delete selected permanently',
  'content.content_list.empty_trash': 'Empty trash',
  'content.content_list.empty_trash_limit':
    'Empty trash is limited to {count} items. Narrow the current trash query before previewing permanent deletion.',
  'content.content_list.permanent_delete_title': 'Permanently delete content?',
  'content.content_list.restore_title': 'Restore content?',
  'content.content_list.move_to_trash_title': 'Move content to trash?',
  'content.content_list.lifecycle_resolving':
    'Resolving the current selection on the server…',
  'content.content_list.lifecycle_resolved':
    'The server resolved {count} content items.',
  'content.content_list.lifecycle_examples': 'Examples: {examples}',
  'content.content_list.lifecycle_eligibility':
    'Eligible: {accepted}; skipped: {skipped}; failed: {failed}.',
  'content.content_list.permanent_delete_warning':
    'This cannot be undone. Type {count} to confirm the exact scope.',
  'content.content_list.permanent_delete_count_label':
    'Type the resolved item count to confirm permanent deletion',
  'content.content_list.lifecycle_completed_audit':
    'Completed. Audit reference: {reference}',
  'content.content_list.lifecycle_completed_summary':
    'Completed: {accepted} accepted, {skipped} skipped, {failed} failed. Audit reference: {reference}',
  'content.content_list.lifecycle_exceptions': 'Lifecycle exceptions',
  'content.content_list.lifecycle_close': 'Close',
  'content.content_list.lifecycle_renew_preview': 'Renew preview',
  'content.content_list.lifecycle_confirm_count': 'Confirm {count}',
  'content.content_list.view_published_article': 'View published article',
  'content.content_list.edit': 'Edit',
  'content.content_list.delete': 'Delete',
  'content.content_list.delete_confirm_title': 'Delete content?',
  'content.content_list.delete_confirm_message':
    'Are you sure you want to delete "{title}"? This cannot be undone.',
  'content.content_list.cancel': 'Cancel',
  'content.content_list.source_material': 'Source material',
  'content.content_list.view_article': 'View article',
  'content.content_list.view_article_button': 'View Article',

  // ContentList — restored view and server-query reporting (#2452)
  'content.content_list.dropped_title':
    'Part of this view could not be applied',
  'content.content_list.dropped_item': '{target}: {reason}',
  'content.content_list.dropped_dismiss': 'Dismiss',
  'content.content_list.drop_unknown_column': 'that column no longer exists',
  'content.content_list.drop_hidden_column':
    'that column is not published by this list',
  'content.content_list.drop_structural_column':
    'that column carries no query state',
  'content.content_list.drop_no_server_field':
    'that column cannot be queried on the server',
  'content.content_list.drop_unsupported_operator':
    'that comparison is not supported',
  'content.content_list.drop_unsupported_value':
    'that value could not be used here',
  'content.content_list.drop_malformed': 'that entry could not be read',
  'content.content_list.drop_out_of_range':
    'that value was outside the allowed range',
  'content.content_list.drop_filter_widened':
    'could not be applied exactly, so the list may include rows it would have excluded',
  'content.content_list.drop_unlisted_value':
    'filtered by "{value}", which is not one of the listed options',
  'content.content_list.drop_unrepresentable_filter':
    '{target} is filtered by "{value}", which this control cannot show — pick an option to replace it',
  'content.content_list.drop_page_unreachable':
    'page {requested} cannot be loaded — the list stops at page {landed}, which is what is shown',
  'content.content_list.drop_unpaginated':
    'an unpaginated list is not available from the server; the default page size is in use',
  'content.content_list.result_truncated':
    'The server shortened this answer to fit its size limit, so some rows are not shown. Narrow the list or use a smaller page size.',

  // ContentList — saved views (#2452)
  'content.content_list.saved_views': 'Saved views',
  'content.content_list.saved_view_none': 'No saved view',
  'content.content_list.saved_view_name': 'Name for this view',
  'content.content_list.saved_view_name_placeholder': 'Name this view',
  'content.content_list.saved_view_save': 'Save view',
  'content.content_list.saved_view_delete': 'Delete view',
});
