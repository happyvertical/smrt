/**
 * Declared recipes for smrt-events (#3590, #3604): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Event } from './models/Event.js';
import { EventParticipant } from './models/EventParticipant.js';
import { EventSeries } from './models/EventSeries.js';
import { EventType } from './models/EventType.js';

/** Events: Schedule events, group them in series and track who takes part. */
export class CalendarRecipe extends SmrtRecipe {
  static id = 'events.calendar';
  static help = './calendar.recipe.md';
  static label = 'Events';
  static labelKey = 'events.recipe.events';
  static summary =
    'Schedule events, group them in series and track who takes part.';
  static summaryKey =
    'events.recipe.schedule_events_group_them_in_series_and_track_who_takes_part';
  static synonyms = [
    'calendar',
    'schedule',
    'meetings',
    'bookings',
    'attendees',
  ];
  static section = {
    id: 'calendar',
    label: 'Calendar',
    labelKey: 'events.recipe.calendar',
    icon: 'calendar',
    description: 'Events and what is scheduled when.',
    descriptionKey: 'events.recipe.events_and_what_is_scheduled_when',
  };
  static models = [Event, EventType, EventSeries, EventParticipant];
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'route',
      path: '/events/meeting',
      export: '@happyvertical/smrt-events/svelte#MeetingView',
      label: 'Meeting view',
      labelKey: 'events.recipe.meeting_view',
    },
  ] as const;
  static nav = [
    {
      label: 'Events',
      labelKey: 'events.recipe.events',
      model: Event,
      icon: 'calendar',
      description: 'Everything on your calendar, with who and when.',
      descriptionKey:
        'events.recipe.everything_on_your_calendar_with_who_and_when',
    },
    {
      label: 'Event types',
      labelKey: 'events.recipe.event_types',
      model: EventType,
      icon: 'tag',
      description: 'The kinds of events you run, such as workshops or classes.',
      descriptionKey:
        'events.recipe.the_kinds_of_events_you_run_such_as_workshops_or_classes',
    },
    {
      label: 'Event series',
      labelKey: 'events.recipe.event_series',
      model: EventSeries,
      icon: 'repeat',
      description: 'Repeating schedules, like a class every Tuesday evening.',
      descriptionKey:
        'events.recipe.repeating_schedules_like_a_class_every_tuesday_evening',
    },
  ];
  static options = {
    Event: {
      fields: {
        parentId: { visibility: 'hidden' },
        round: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        externalId: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
        timeZone: { visibility: 'hidden' },
      },
    },
    EventType: {
      fields: {
        schema: { visibility: 'hidden' },
        participantSchema: { visibility: 'hidden' },
      },
    },
    EventSeries: {
      fields: {
        metadata: { visibility: 'hidden' },
        externalId: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
      },
    },
    EventParticipant: {
      fields: {
        groupId: { visibility: 'hidden' },
        placement: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        externalId: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
      },
    },
  } as const;
}
