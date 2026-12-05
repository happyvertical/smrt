/**
 * Events Module Svelte Types
 *
 * TypeScript interfaces for events module UI components.
 */

/**
 * Council/organization that holds meetings
 */
export interface Council {
  id: string;
  slug: string;
  name: string;
  timezone?: string;
}

/**
 * Meeting details for MeetingView
 */
export interface Meeting {
  id: string;
  slug: string;
  name: string;
  /** ISO datetime; an omitted UTC offset is interpreted as UTC for stable SSR. */
  startDate: string;
  status?: string;
  agendaUrl?: string;
  minutesUrl?: string;
  videoUrl?: string;
  highlightsUrl?: string;
  council?: Council;
}

/**
 * Props for MeetingView component
 */
export interface MeetingViewProps {
  /** Display override; falls back to the council zone, then UTC. */
  timeZone?: string;
  meeting: Meeting;
  calendarUrl?: string;
}
