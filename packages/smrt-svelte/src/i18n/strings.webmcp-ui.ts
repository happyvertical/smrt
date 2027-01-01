import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'ui.list_surface.refresh': 'Refresh',
  'ui.list_surface.sort': 'Sort',
  'ui.list_surface.sort_description':
    'Re-order the list the way its column headers do. Payload: {payload} with exactly one rule; sortable columns: {columns}. The current order is state.sort.',
  'ui.list_surface.find': 'Find',
  'ui.list_surface.find_description':
    'Look rows up by {labels}. Payload: {payload} — rows containing it (any case) are published in state.rows; empty text clears.',
  'ui.application_data_inspection.title': 'Application data inspection',
  'ui.application_data_inspection.refresh': 'Refresh diagnostics',
  'ui.application_data_inspection.unavailable': 'Diagnostics unavailable',
  'ui.application_data_inspection.total': 'Showing {shown} of {total} views',
  'ui.application_data_inspection.dependencies': 'Dependencies',
  'ui.application_data_inspection.policy': 'Policy',
  'ui.application_data_inspection.status': 'Status',
  'ui.application_data_inspection.subscribers': 'Subscribers',
  'ui.application_data_inspection.inFlight': 'In flight',
  'ui.application_data_inspection.yes': 'Yes',
  'ui.application_data_inspection.no': 'No',
  'ui.application_data_inspection.updatedAt': 'Updated (Unix ms)',
  'ui.application_data_inspection.source': 'Source',
  'ui.application_data_inspection.reason': 'Reason',
  'ui.application_data_inspection.hits': 'Hits',
  'ui.application_data_inspection.misses': 'Misses',
  'ui.application_data_inspection.failure': 'Failure',
  'ui.application_data_inspection.lastRefreshAt': 'Last refresh (Unix ms)',
  'ui.application_data_inspection.ageMs': 'Age (ms)',
  'ui.webmcp_ui.list_form_controls':
    'List the controls currently mounted in smrt forms.',
  'ui.webmcp_ui.inspect_form_control':
    'Inspect one currently mounted smrt form control.',
  'ui.webmcp_ui.execute_form_control':
    'Execute an allowed command on a mounted smrt form control. Agent mutations are consent-gated. An agent never moves keyboard focus: `focus` scrolls the control into view and highlights it.',
  'ui.webmcp_ui.list_data_surfaces':
    'List the data surfaces currently mounted in this smrt Provider.',
  'ui.webmcp_ui.inspect_data_surface':
    'Inspect one currently mounted smrt data surface.',
  'ui.webmcp_ui.execute_data_surface_control':
    'Execute a bounded visible-state command on a mounted smrt data surface.',
});
