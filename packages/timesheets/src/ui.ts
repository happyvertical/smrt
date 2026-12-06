/**
 * Timesheets Module UI Slot Declarations
 *
 * UI extension points for the timesheets module. Components are implemented in
 * the ./svelte subpath and are props-driven: hosts load entries and pass plain
 * view objects.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Timesheets module UI slots
 */
export const TIMESHEETS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'time-entry-card': {
    id: 'time-entry-card',
    label: 'Time Entry Card',
    labelKey: 'timesheets.metadata.time_entry_card',
    description: 'Card component for displaying time entries',
    descriptionKey:
      'timesheets.metadata.card_component_for_displaying_time_entries',
    icon: 'clock',
    category: 'display',
    order: 1,
    propsInterface: 'TimeEntryCardProps',
  },
  'time-entry-list': {
    id: 'time-entry-list',
    label: 'Time Entry List',
    labelKey: 'timesheets.metadata.time_entry_list',
    description: 'List of time entries with optional selection',
    descriptionKey:
      'timesheets.metadata.list_of_time_entries_with_optional_selection',
    icon: 'list',
    category: 'list',
    order: 2,
    propsInterface: 'TimeEntryListProps',
  },
  'time-summary': {
    id: 'time-summary',
    label: 'Time Summary',
    labelKey: 'timesheets.metadata.time_summary',
    description: 'Summary statistics for time entries',
    descriptionKey: 'timesheets.metadata.summary_statistics_for_time_entries',
    icon: 'chart',
    category: 'display',
    order: 3,
    propsInterface: 'TimeSummaryProps',
  },
  'duration-display': {
    id: 'duration-display',
    label: 'Duration Display',
    labelKey: 'timesheets.metadata.duration_display',
    description: 'Formats hours for display in decimal or HH:MM format',
    descriptionKey:
      'timesheets.metadata.formats_hours_for_display_in_decimal_or_hh_mm_format',
    icon: 'timer',
    category: 'display',
    order: 4,
    propsInterface: 'DurationDisplayProps',
  },
  'time-entry-approval-queue': {
    id: 'time-entry-approval-queue',
    label: 'Time Entry Approval Queue',
    labelKey: 'timesheets.metadata.time_entry_approval_queue',
    description: 'Review list with approve and reject-with-reason actions',
    descriptionKey:
      'timesheets.metadata.review_list_with_approve_and_reject_with_reason_actions',
    icon: 'check',
    category: 'action',
    order: 5,
    propsInterface: 'TimeEntryApprovalQueueProps',
  },
};

/**
 * Timesheets module metadata
 */
export const TIMESHEETS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-timesheets',
  displayName: 'Timesheets',
  displayNameKey: 'timesheets.metadata.timesheets',
  description:
    'Shared time entries with approval, correction, and immutable commercial snapshots',
  descriptionKey:
    'timesheets.metadata.shared_time_entries_with_approval_correction_and_immutable_commercial_snapshots',
  uiSlots: TIMESHEETS_UI_SLOTS,
  models: [
    'ServiceTimeEntry',
    'ServiceChargeSnapshot',
    'ServiceCompensationSnapshot',
  ],
  collections: [
    'ServiceTimeEntryCollection',
    'ServiceChargeSnapshotCollection',
    'ServiceCompensationSnapshotCollection',
  ],
};
