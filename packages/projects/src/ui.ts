/**
 * Projects Module UI Slot Declarations
 *
 * This file defines the UI extension points for the projects module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Projects module UI slots
 */
export const PROJECTS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'development-request-form': {
    id: 'development-request-form',
    label: 'Development Request Form',
    labelKey: 'projects.metadata.development_request_form',
    description: 'Reusable managed-application request submission form',
    descriptionKey:
      'projects.metadata.reusable_managed_application_request_submission_form',
    icon: 'send',
    category: 'form',
    order: 1,
    propsInterface: 'DevelopmentRequestFormProps',
  },
  'development-request-list': {
    id: 'development-request-list',
    label: 'Development Request List',
    labelKey: 'projects.metadata.development_request_list',
    description: 'Requester-facing list of managed development requests',
    descriptionKey:
      'projects.metadata.requester_facing_list_of_managed_development_requests',
    icon: 'list',
    category: 'list',
    order: 2,
    propsInterface: 'DevelopmentRequestListProps',
  },
  'development-request-detail': {
    id: 'development-request-detail',
    label: 'Development Request Detail',
    labelKey: 'projects.metadata.development_request_detail',
    description: 'Provider-neutral request detail and delivery timeline',
    descriptionKey:
      'projects.metadata.provider_neutral_request_detail_and_delivery_timeline',
    icon: 'file-text',
    category: 'display',
    order: 3,
    propsInterface: 'DevelopmentRequestDetailProps',
  },
  'development-board': {
    id: 'development-board',
    label: 'Development Board',
    labelKey: 'projects.metadata.development_board',
    description: 'Visibility-filtered projection of connected delivery work',
    descriptionKey:
      'projects.metadata.visibility_filtered_projection_of_connected_delivery_work',
    icon: 'columns',
    category: 'display',
    order: 4,
    propsInterface: 'DevelopmentBoardProps',
  },
  'project-board': {
    id: 'project-board',
    label: 'Project Board',
    labelKey: 'projects.metadata.project_board',
    description: 'Provider-backed project status board',
    descriptionKey: 'projects.metadata.provider_backed_project_status_board',
    icon: 'columns',
    category: 'display',
    order: 5,
    propsInterface: 'ProjectBoardProps',
  },
  'delivery-status': {
    id: 'delivery-status',
    label: 'Delivery Status',
    labelKey: 'projects.metadata.delivery_status',
    description: 'Ordered timeline of delivery outcomes',
    descriptionKey: 'projects.metadata.ordered_timeline_of_delivery_outcomes',
    icon: 'activity',
    category: 'display',
    order: 6,
    propsInterface: 'DeliveryStatusProps',
  },
  'preview-approval': {
    id: 'preview-approval',
    label: 'Preview Approval',
    labelKey: 'projects.metadata.preview_approval',
    description: 'Approve or reject a managed delivery preview',
    descriptionKey:
      'projects.metadata.approve_or_reject_a_managed_delivery_preview',
    icon: 'eye',
    category: 'action',
    order: 6,
    propsInterface: 'PreviewApprovalPanelProps',
  },
  'assistance-launcher': {
    id: 'assistance-launcher',
    label: 'Assistance Launcher',
    labelKey: 'projects.metadata.assistance_launcher',
    description: 'Open a contextual support or development conversation',
    descriptionKey:
      'projects.metadata.open_a_contextual_support_or_development_conversation',
    icon: 'message-circle',
    category: 'form',
    order: 7,
    propsInterface: 'AssistanceLauncherProps',
  },
  'service-evidence-list': {
    id: 'service-evidence-list',
    label: 'Service Evidence List',
    labelKey: 'projects.metadata.service_evidence_list',
    description: 'Shared service duration, charge, and compensation evidence',
    descriptionKey:
      'projects.metadata.shared_service_duration_charge_and_compensation_evidence',
    icon: 'receipt',
    category: 'display',
    order: 8,
    propsInterface: 'ServiceEvidenceListProps',
  },
  'time-entry-card': {
    id: 'time-entry-card',
    label: 'Time Entry Card',
    labelKey: 'projects.metadata.time_entry_card',
    description: 'Card component for displaying time entries',
    descriptionKey:
      'projects.metadata.card_component_for_displaying_time_entries',
    icon: 'clock',
    category: 'display',
    order: 3,
    propsInterface: 'TimeEntryCardProps',
  },
  'time-entry-list': {
    id: 'time-entry-list',
    label: 'Time Entry List',
    labelKey: 'projects.metadata.time_entry_list',
    description: 'List of time entries with optional selection',
    descriptionKey:
      'projects.metadata.list_of_time_entries_with_optional_selection',
    icon: 'list',
    category: 'list',
    order: 4,
    propsInterface: 'TimeEntryListProps',
  },
  'time-summary': {
    id: 'time-summary',
    label: 'Time Summary',
    labelKey: 'projects.metadata.time_summary',
    description: 'Summary statistics for time entries',
    descriptionKey: 'projects.metadata.summary_statistics_for_time_entries',
    icon: 'chart',
    category: 'display',
    order: 5,
    propsInterface: 'TimeSummaryProps',
  },
  'duration-display': {
    id: 'duration-display',
    label: 'Duration Display',
    labelKey: 'projects.metadata.duration_display',
    description: 'Formats hours for display in decimal or HH:MM format',
    descriptionKey:
      'projects.metadata.formats_hours_for_display_in_decimal_or_hh_mm_format',
    icon: 'timer',
    category: 'display',
    order: 6,
    propsInterface: 'DurationDisplayProps',
  },
  'approval-actions': {
    id: 'approval-actions',
    label: 'Approval Actions',
    labelKey: 'projects.metadata.approval_actions',
    description: 'Status-based action buttons for approval workflow',
    descriptionKey:
      'projects.metadata.status_based_action_buttons_for_approval_workflow',
    icon: 'check',
    category: 'action',
    order: 7,
    propsInterface: 'ApprovalActionsProps',
  },
  'bulk-actions': {
    id: 'bulk-actions',
    label: 'Bulk Actions',
    labelKey: 'projects.metadata.bulk_actions',
    description: 'Action bar for bulk operations on selected items',
    descriptionKey:
      'projects.metadata.action_bar_for_bulk_operations_on_selected_items',
    icon: 'select-all',
    category: 'action',
    order: 8,
    propsInterface: 'BulkActionsProps',
  },
  'reject-dialog': {
    id: 'reject-dialog',
    label: 'Reject Dialog',
    labelKey: 'projects.metadata.reject_dialog',
    description: 'Modal dialog for rejecting with a reason',
    descriptionKey:
      'projects.metadata.modal_dialog_for_rejecting_with_a_reason',
    icon: 'x-circle',
    category: 'form',
    order: 9,
    propsInterface: 'RejectDialogProps',
  },
};

/**
 * Projects module metadata
 */
export const PROJECTS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-projects',
  displayName: 'Projects',
  displayNameKey: 'projects.metadata.projects',
  description:
    'Provider-agnostic project management with managed-app request intake and time tracking',
  descriptionKey:
    'projects.metadata.provider_agnostic_project_management_with_managed_app_request_intake_and_time_tracking',
  uiSlots: PROJECTS_UI_SLOTS,
  models: [
    'Repository',
    'WorkItem',
    'PullRequest',
    'Project',
    'Comment',
    'Label',
    'ProjectIntegration',
    'ProjectIntegrationAudit',
    'DevelopmentRequest',
    'DevelopmentRequestHistory',
    'DevelopmentRequestWorkLink',
    'ProjectDeliveryEvent',
    'PreviewApproval',
    'AssistanceRequest',
    'AssistanceRequestEvent',
    'ServiceTimeEntry',
    'ServiceChargeSnapshot',
    'ServiceCompensationSnapshot',
  ],
  collections: [
    'RepositoryCollection',
    'WorkItemCollection',
    'PullRequestCollection',
    'ProjectCollection',
    'CommentCollection',
    'LabelCollection',
    'ProjectIntegrationCollection',
    'ProjectIntegrationAuditCollection',
    'DevelopmentRequestCollection',
    'DevelopmentRequestHistoryCollection',
    'DevelopmentRequestWorkLinkCollection',
    'ProjectDeliveryEventCollection',
    'PreviewApprovalCollection',
    'AssistanceRequestCollection',
    'AssistanceRequestEventCollection',
    'ServiceTimeEntryCollection',
    'ServiceChargeSnapshotCollection',
    'ServiceCompensationSnapshotCollection',
  ],
};
