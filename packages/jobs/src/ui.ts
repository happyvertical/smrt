/**
 * Jobs Module UI Slot Declarations
 *
 * This file defines the UI extension points for the jobs module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Jobs module UI slots
 */
export const JOBS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'job-dashboard': {
    id: 'job-dashboard',
    label: 'Job Dashboard',
    labelKey: 'jobs.metadata.job_dashboard',
    description: 'Combined overview panel for background jobs',
    descriptionKey: 'jobs.metadata.combined_overview_panel_for_background_jobs',
    icon: 'briefcase',
    category: 'admin',
    order: 1,
    propsInterface: 'JobDashboardProps',
  },
  'job-list': {
    id: 'job-list',
    label: 'Job List',
    labelKey: 'jobs.metadata.job_list',
    description: 'Filterable, sortable list of background jobs',
    descriptionKey: 'jobs.metadata.filterable_sortable_list_of_background_jobs',
    icon: 'list',
    category: 'list',
    order: 2,
    propsInterface: 'JobListProps',
  },
  'job-detail': {
    id: 'job-detail',
    label: 'Job Detail',
    labelKey: 'jobs.metadata.job_detail',
    description: 'Detailed view of a single job',
    descriptionKey: 'jobs.metadata.detailed_view_of_a_single_job',
    icon: 'file-text',
    category: 'detail',
    order: 3,
    propsInterface: 'JobDetailProps',
  },
  'job-stats': {
    id: 'job-stats',
    label: 'Job Stats',
    labelKey: 'jobs.metadata.job_stats',
    description: 'Statistics dashboard for job queues',
    descriptionKey: 'jobs.metadata.statistics_dashboard_for_job_queues',
    icon: 'bar-chart',
    category: 'display',
    order: 4,
    propsInterface: 'JobStatsProps',
  },
  'job-actions': {
    id: 'job-actions',
    label: 'Job Actions',
    labelKey: 'jobs.metadata.job_actions',
    description: 'Action buttons for job operations',
    descriptionKey: 'jobs.metadata.action_buttons_for_job_operations',
    icon: 'more-horizontal',
    category: 'action',
    order: 5,
    propsInterface: 'JobActionsProps',
  },
  'job-status-badge': {
    id: 'job-status-badge',
    label: 'Job Status Badge',
    labelKey: 'jobs.metadata.job_status_badge',
    description: 'Status indicator for job states',
    descriptionKey: 'jobs.metadata.status_indicator_for_job_states',
    icon: 'tag',
    category: 'display',
    order: 6,
    propsInterface: 'JobStatusBadgeProps',
  },
};

/**
 * Jobs module metadata
 */
export const JOBS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-jobs',
  displayName: 'Jobs',
  displayNameKey: 'jobs.metadata.jobs',
  description: 'Background job processing with persistence and scheduling',
  descriptionKey:
    'jobs.metadata.background_job_processing_with_persistence_and_scheduling',
  uiSlots: JOBS_UI_SLOTS,
  models: ['Job', 'JobQueue'],
  collections: ['JobCollection', 'JobQueueCollection'],
};
