import { render } from 'svelte/server';
import Harness from './MeetingViewHarness.svelte';
import type { Meeting } from '../src/svelte/types.js';

export function renderMeeting(locale: string, meeting: Meeting, timeZone?: string) {
  return render(Harness, { props: { locale, meeting, timeZone } }).body;
}
