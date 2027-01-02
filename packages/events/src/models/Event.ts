/**
 * Event model - Hierarchical event instances
 *
 * Infinitely nestable: Game → Period → Goal → Assist
 */

import type { Asset } from '@happyvertical/smrt-assets';
import {
  assertValidOwnedAssetRelationship,
  assertValidOwnedAssetSortOrder,
  resolveOwnedAssetsById,
} from '@happyvertical/smrt-assets';
import {
  crossPackageRef,
  field,
  foreignKey,
  guardedJsonRecord,
  SmrtHierarchical,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { EventOptions, EventStatus } from '../types';

const eventMetadataJson = guardedJsonRecord({ fieldName: 'metadata' });

@TenantScoped({ mode: 'optional' })
@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get', 'create', 'update'] },
})
export class Event extends SmrtHierarchical {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({ description: 'What the event is called.' })
  name: string = '';
  @field({ description: 'The series this event is part of, if any.' })
  @foreignKey('EventSeries', {
    nullable: true,
    constraint: { engines: ['postgres', 'sqlite'] },
  })
  seriesId: string | null = null; // FK to EventSeries (nullable for standalone events)
  // DuckDB cannot enforce a self-FK; PostgreSQL/SQLite retain the physical
  // constraint while every engine retains UUID relationship semantics and
  // application-side delete enforcement.
  @foreignKey('Event', {
    nullable: true,
    constraint: { engines: ['postgres', 'sqlite'] },
  })
  override parentId: string | null = null;
  @field({ description: 'The kind of event.' })
  @foreignKey('EventType', {
    nullable: true,
    constraint: { engines: ['postgres', 'sqlite'] },
  })
  typeId: string | null = null; // FK to EventType
  @field({ description: 'Where it takes place.' })
  @crossPackageRef('@happyvertical/smrt-places:Place', { nullable: true })
  placeId: string | null = null; // FK to Place (from @happyvertical/smrt-places)
  @field({ description: 'What the event is about.' })
  description = '';
  @field({ description: 'When it starts.' })
  startDate: Date | null = null;
  @field({ description: 'When it ends.' })
  endDate: Date | null = null;
  /**
   * True when the event occupies whole calendar days rather than a time
   * range. `startDate` is the first day (local midnight in `timeZone`) and
   * `endDate`, when set, is the exclusive end (midnight after the last day).
   */
  @field({ description: 'Whether the event lasts all day.' })
  allDay: boolean = false;
  /**
   * IANA time zone the event is scheduled in (for example
   * `America/Edmonton`). Empty means "inherit" from the series, place, or
   * site. Calendars and recurrence expansion compute wall-clock days in it.
   */
  timeZone = '';
  @field({
    description: 'scheduled, in progress, completed, cancelled or postponed.',
  })
  status: EventStatus = 'scheduled';
  @field({ type: 'integer', nullable: true })
  round: number | null = null; // Sequence/round number in series
  metadata = ''; // JSON metadata (stored as text)
  externalId = ''; // External system identifier
  source = ''; // Source system

  // Timestamps
  createdAt = new Date();
  updatedAt = new Date();

  constructor(options: EventOptions = {}) {
    super(options);

    // `@smrt()` hydrates plain scalar fields from `options` automatically (#6626);
    // only custom empty-to-null date/FK coercions and JSON record encoding stay here.
    if (options.seriesId !== undefined)
      this.seriesId = options.seriesId || null;
    if (options.typeId !== undefined) this.typeId = options.typeId || null;
    if (options.placeId !== undefined) this.placeId = options.placeId || null;
    if (options.startDate !== undefined)
      this.startDate = options.startDate || null;
    if (options.endDate !== undefined) this.endDate = options.endDate || null;
    // SQL NULL means absent metadata. Preserve it on replay and let
    // getMetadata() supply the empty record without serializing a write.
    if (options.metadata !== undefined && options.metadata !== null) {
      this.metadata =
        typeof options.metadata === 'string'
          ? options.metadata
          : eventMetadataJson.serialize(options.metadata);
    }
  }

  /**
   * Get metadata as parsed object
   *
   * @returns Parsed metadata object or empty object
   */
  getMetadata(): Record<string, unknown> {
    return eventMetadataJson.parse(this.metadata);
  }

  /**
   * Set metadata from object
   *
   * @param data - Metadata object to store
   */
  setMetadata(data: Record<string, unknown>): void {
    this.metadata = eventMetadataJson.serialize(data);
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
   * Update event status
   *
   * @param newStatus - New status to set
   */
  async updateStatus(newStatus: EventStatus): Promise<void> {
    this.status = newStatus;
    this.updatedAt = new Date();
    await this.save();
  }

  /**
   * Get the series for this event
   *
   * @returns EventSeries instance or null
   */
  async getSeries() {
    if (!this.seriesId) return null;

    const { EventSeriesCollection } = await import(
      '../collections/EventSeriesCollection'
    );
    const collection = await EventSeriesCollection.create(this.options);

    return await collection.get({ id: this.seriesId });
  }

  /**
   * Get the event type
   *
   * @returns EventType instance or null
   */
  async getType() {
    if (!this.typeId) return null;

    const { EventTypeCollection } = await import(
      '../collections/EventTypeCollection'
    );
    const collection = await EventTypeCollection.create(this.options);

    return await collection.get({ id: this.typeId });
  }

  /**
   * Get the place for this event
   *
   * @returns Place instance or null when unset or missing
   */
  async getPlace() {
    if (!this.placeId) return null;

    const { PlaceCollection } = await import('@happyvertical/smrt-places');
    const collection = await PlaceCollection.create(this.options);

    return await collection.get({ id: this.placeId });
  }

  // Hierarchy traversal (getParent / getChildren / getAncestors /
  // getDescendants / getHierarchy / moveTo) provided by SmrtHierarchical.

  /**
   * Get the root event (top-level ancestor) of this event's hierarchy.
   *
   * @returns Root event instance — `this` when already root
   */
  async getRootEvent(): Promise<Event> {
    const ancestors = await this.getAncestors();
    return (ancestors.length > 0 ? ancestors[0] : this) as Event;
  }

  /**
   * Get all participants for this event
   *
   * @returns Array of EventParticipant instances
   */
  async getParticipants() {
    const { EventParticipantCollection } = await import(
      '../collections/EventParticipantCollection'
    );
    const collection = await EventParticipantCollection.create(this.options);

    return await collection.list({ where: { eventId: this.id } });
  }

  private async getEventAssetCollection() {
    const { EventAssetCollection } = await import(
      '../collections/EventAssetCollection'
    );
    return EventAssetCollection.create({ db: this.db });
  }
  async getAssets(relationship?: string): Promise<Asset[]> {
    if (!this.id) {
      return [];
    }

    const eventAssets = await this.getEventAssetCollection();
    const linkedAssets = await eventAssets.byLeft(
      this.id,
      relationship ? { relationship } : {},
    );

    return resolveOwnedAssetsById(
      this.db,
      linkedAssets.map((link) => link.assetId),
      this.tenantId,
    );
  }

  async addAsset(
    asset: Asset,
    relationship = 'attachment',
    sortOrder = 0,
  ): Promise<void> {
    if (!this.id || !asset.id) {
      throw new Error('Cannot associate unsaved event or asset');
    }

    assertValidOwnedAssetRelationship(relationship);
    assertValidOwnedAssetSortOrder(sortOrder);

    const eventAssets = await this.getEventAssetCollection();
    await eventAssets.attach(this.id, asset.id, {
      relationship,
      sortOrder,
      tenantId: this.tenantId,
    });
  }

  async removeAsset(assetId: string, relationship?: string): Promise<void> {
    if (!this.id) {
      return;
    }

    const eventAssets = await this.getEventAssetCollection();
    await eventAssets.detach(
      this.id,
      assetId,
      relationship ? { relationship } : {},
    );
  }

  /**
   * Check if event is currently in progress
   *
   * @returns True if current time is between start and end
   */
  isInProgress(): boolean {
    if (this.status !== 'in_progress') return false;

    const now = new Date();
    if (this.startDate && now < this.startDate) return false;
    if (this.endDate && now > this.endDate) return false;

    return true;
  }

  /**
   * Check if event is a root event (no parent)
   *
   * @returns True if parentId is null/empty
   */
  isRoot(): boolean {
    return !this.parentId;
  }
}
