/**
 * Issue #6627: `Event.getPlace()` and sibling relationship loaders
 * (`EventParticipant.getProfile()`, `EventSeries.getOrganizer()`) return `null`
 * for unset or missing foreign-key targets, and propagate database/query
 * failures instead of masking them as `null`.
 */
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { PlaceCollection } from '@happyvertical/smrt-places';
import { ProfileCollection } from '@happyvertical/smrt-profiles';
import type { DatabaseInterface } from '@happyvertical/sql';
import { describe, expect, it } from 'vitest';
import { EventCollection } from '../collections/EventCollection.js';
import { EventParticipantCollection } from '../collections/EventParticipantCollection.js';
import { EventSeriesCollection } from '../collections/EventSeriesCollection.js';
import { Event } from '../models/Event.js';
import { EventParticipant } from '../models/EventParticipant.js';
import { EventSeries } from '../models/EventSeries.js';

describe('Event relationship error propagation (#6627)', () => {
  it('returns null when FK is null or target record does not exist, and resolves existing targets', async () => {
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    try {
      const places = await PlaceCollection.create({ db });
      const arena = await places.create({ name: 'Main Arena' });
      await arena.save();

      const events = await EventCollection.create({ db });

      const withoutPlace = await events.create({ name: 'Standalone Event' });
      expect(await withoutPlace.getPlace()).toBeNull();

      const missingPlace = await events.create({
        name: 'Dangling Event',
        placeId: '00000000-0000-4000-8000-000000000099',
      });
      expect(await missingPlace.getPlace()).toBeNull();

      const linked = await events.create({
        name: 'Championship',
        placeId: arena.id,
      });
      const resolvedPlace = await linked.getPlace();
      expect(resolvedPlace?.id).toBe(arena.id);
      expect(resolvedPlace?.name).toBe('Main Arena');

      const profiles = await ProfileCollection.create({ db });
      expect(profiles).toBeDefined();

      const seriesColl = await EventSeriesCollection.create({ db });
      const missingOrganizerSeries = await seriesColl.create({
        name: 'Annual Cup',
        organizerId: '00000000-0000-4000-8000-000000000098',
      });
      expect(await missingOrganizerSeries.getOrganizer()).toBeNull();

      const participantColl = await EventParticipantCollection.create({ db });
      const missingProfileParticipant = await participantColl.create({
        eventId: linked.id!,
        profileId: '00000000-0000-4000-8000-000000000097',
        role: 'speaker',
      });
      expect(await missingProfileParticipant.getProfile()).toBeNull();
    } finally {
      await db.close?.();
    }
  });

  it('propagates database failures from getPlace, getProfile, and getOrganizer instead of swallowing them', async () => {
    const brokenDb = {
      url: ':memory:',
      query: async () => {
        throw new Error('simulated database connection failure');
      },
      get: async () => {
        throw new Error('simulated database connection failure');
      },
      single: async () => {
        throw new Error('simulated database connection failure');
      },
      many: async () => {
        throw new Error('simulated database connection failure');
      },
      tableExists: async () => {
        throw new Error('simulated database connection failure');
      },
    } as unknown as DatabaseInterface;

    const event = new Event({
      db: brokenDb,
      name: 'Broken DB Event',
      placeId: '00000000-0000-4000-8000-000000000001',
    });
    await expect(event.getPlace()).rejects.toThrow(/simulated database|table/i);

    const participant = new EventParticipant({
      db: brokenDb,
      eventId: '00000000-0000-4000-8000-000000000001',
      profileId: '00000000-0000-4000-8000-000000000002',
      role: 'speaker',
    });
    await expect(participant.getProfile()).rejects.toThrow(
      /simulated database|table/i,
    );

    const series = new EventSeries({
      db: brokenDb,
      name: 'Broken DB Series',
      organizerId: '00000000-0000-4000-8000-000000000003',
    });
    await expect(series.getOrganizer()).rejects.toThrow(
      /simulated database|table/i,
    );
  });
});
