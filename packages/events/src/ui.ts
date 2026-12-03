/**
 * Events Module UI Slot Declarations
 *
 * This file defines the UI extension points for the events module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Events module UI slots
 */
export const EVENTS_UI_SLOTS: Record<string, ModuleUISlot> = {
  'meeting-view': {
    id: 'meeting-view',
    label: 'Meeting View',
    labelKey: 'events.metadata.meeting_view',
    description: 'Full meeting details with documents and resources',
    descriptionKey:
      'events.metadata.full_meeting_details_with_documents_and_resources',
    icon: 'calendar',
    category: 'detail',
    order: 1,
    propsInterface: 'MeetingViewProps',
  },
};

/**
 * Events module metadata
 */
export const EVENTS_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-events',
  displayName: 'Events',
  displayNameKey: 'events.metadata.events',
  description: 'Hierarchical event management with participant tracking',
  descriptionKey:
    'events.metadata.hierarchical_event_management_with_participant_tracking',
  uiSlots: EVENTS_UI_SLOTS,
  models: ['Event', 'EventParticipant', 'EventSeries', 'Meeting', 'Deadline'],
  collections: [
    'EventCollection',
    'EventParticipantCollection',
    'EventSeriesCollection',
  ],
};
