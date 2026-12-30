/**
 * EventParticipant model - Links participants to events
 *
 * Tracks who participated in an event with role and placement
 */

import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { EventParticipantOptions } from '../types';

@TenantScoped({ mode: 'optional' })
@smrt({
  // Junction table - uses event_id + profile_id + role as natural key
  // instead of slug-based conflict columns
  conflictColumns: ['event_id', 'profile_id', 'role'],
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
  cli: { skipApiCheck: true },
})
export class EventParticipant extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  // id inherited from SmrtObject

  @field({ description: 'The event the person takes part in.' })
  @foreignKey('Event')
  eventId = ''; // FK to Event
  @field({ description: 'The person taking part.' })
  @crossPackageRef('@happyvertical/smrt-profiles:Profile')
  profileId = ''; // FK to Profile (from @happyvertical/smrt-profiles)
  @field({
    description: 'What they do there, for example speaker or attendee.',
  })
  role: string = ''; // Participant role (ParticipantRole or custom)
  @field({ type: 'integer', nullable: true })
  placement: number | null = null; // Numeric position/placement
  groupId = ''; // Optional grouping (e.g., team ID for individual players)
  metadata = ''; // JSON metadata (stored as text)
  externalId = ''; // External system identifier
  source = ''; // Source system

  // Timestamps
  createdAt = new Date();
  updatedAt = new Date();

  constructor(options: EventParticipantOptions = {}) {
    super(options);

    if (options.eventId) this.eventId = options.eventId;
    if (options.profileId) this.profileId = options.profileId;
    if (options.role !== undefined) this.role = options.role;
    if (options.placement !== undefined) this.placement = options.placement;
    if (options.groupId !== undefined) this.groupId = options.groupId;
    if (options.externalId !== undefined) this.externalId = options.externalId;
    if (options.source !== undefined) this.source = options.source;

    // Handle metadata - can be object or JSON string
    if (options.metadata !== undefined) {
      if (typeof options.metadata === 'string') {
        this.metadata = options.metadata;
      } else {
        this.metadata = JSON.stringify(options.metadata);
      }
    }

    if (options.createdAt) this.createdAt = options.createdAt;
    if (options.updatedAt) this.updatedAt = options.updatedAt;
  }

  /**
   * Get metadata as parsed object
   *
   * @returns Parsed metadata object or empty object
   */
  getMetadata(): Record<string, unknown> {
    if (!this.metadata) return {};
    try {
      return JSON.parse(this.metadata);
    } catch {
      return {};
    }
  }

  /**
   * Set metadata from object
   *
   * @param data - Metadata object to store
   */
  setMetadata(data: Record<string, unknown>): void {
    this.metadata = JSON.stringify(data);
  }

  /**
   * Update metadata by merging with existing values
   *
   * @param updates - Partial metadata to merge
   */
  updateMetadata(updates: Record<string, unknown>): void {
    const current = this.getMetadata();
    this.setMetadata({ ...current, ...updates });
  }

  /**
   * Get the event for this participant
   *
   * @returns Event instance or null
   */
  async getEvent() {
    if (!this.eventId) return null;

    const { EventCollection } = await import('../collections/EventCollection');
    const collection = await EventCollection.create(this.options);

    return await collection.get({ id: this.eventId });
  }

  /**
   * Get the profile for this participant
   *
   * @returns Profile instance or null
   */
  async getProfile() {
    if (!this.profileId) return null;

    try {
      const { ProfileCollection } = await import(
        '@happyvertical/smrt-profiles'
      );
      const collection = await ProfileCollection.create(this.options);

      return await collection.get({ id: this.profileId });
    } catch {
      // @happyvertical/smrt-profiles not available
      return null;
    }
  }

  /**
   * Get group participants (others with same groupId)
   *
   * @returns Array of EventParticipant instances
   */
  async getGroupParticipants(): Promise<EventParticipant[]> {
    if (!this.groupId) return [];

    const { EventParticipantCollection } = await import(
      '../collections/EventParticipantCollection'
    );
    const collection = await EventParticipantCollection.create(this.options);

    const participants = await collection.list({
      where: { eventId: this.eventId, groupId: this.groupId },
    });

    // Exclude self from results
    return participants.filter((p: EventParticipant) => p.id !== this.id);
  }

  /**
   * Check if this is a home participant (placement = 0)
   *
   * @returns True if placement is 0
   */
  isHome(): boolean {
    return this.placement === 0;
  }

  /**
   * Check if this is an away participant (placement = 1)
   *
   * @returns True if placement is 1
   */
  isAway(): boolean {
    return this.placement === 1;
  }
}
