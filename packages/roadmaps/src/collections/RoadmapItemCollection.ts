/**
 * RoadmapItemCollection: reads plus the service-backed roadmap actions.
 *
 * Every roadmap operation is an `@method` here so REST, MCP and the CLI all
 * get it (UI/API/MCP parity). Generic create, update and delete stay closed:
 * each action resolves who is acting from the ambient request context, never
 * from the body, and delegates to `RoadmapService`, which holds every rule.
 *
 * @packageDocumentation
 */

import { method, SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { resolveAmbientActor } from '../actor.js';
import { RoadmapItem } from '../models/RoadmapItem.js';
import { RoadmapService } from '../service.js';
import type { RoadmapItemStatus, RoadmapSubject } from '../types.js';

/** One service per database, so its collections are built once. */
const services = new WeakMap<object, RoadmapService>();

/** Subject of a roadmap, flattened into an action body. */
type Subject = RoadmapSubject;

/** Body of `addItem`. */
export interface AddItemAction extends Subject {
  title: string;
  groupKey: string;
  summary?: string;
  status?: RoadmapItemStatus;
  sortOrder?: number;
  evidence?: string;
  isMilestone?: boolean;
  needsOwnerSignOff?: boolean;
  requires?: string[];
}

/** Body of `updateItem`. */
export interface UpdateItemAction {
  itemId: string;
  title?: string;
  summary?: string;
  groupKey?: string;
  sortOrder?: number;
  isMilestone?: boolean;
  needsOwnerSignOff?: boolean;
}

// The item model and this collection carry the same surface; core applies the
// collection's config to its item class.
@smrt({
  api: {
    include: [
      'list',
      'get',
      'roadmapItems',
      'neededFor',
      'itemsByGroup',
      'readyToStart',
      'blockedItems',
      'waitingOnOwner',
      'itemHistory',
      'availableTemplates',
      'seedGroups',
      'addGroup',
      'removeGroup',
      'renameGroup',
      'addItem',
      'proposeItem',
      'acceptItem',
      'updateItem',
      'setStatus',
      'removeItem',
      'addBlocker',
      'removeBlocker',
      'setWaiting',
      'clearWaiting',
      'attachEvidence',
      'requestSignOff',
      'confirmSignOff',
      'linkWork',
      'unlinkWork',
      'reportLinkCompleted',
      'applyTemplate',
    ],
  },
  mcp: {
    include: [
      'list',
      'get',
      'roadmapItems',
      'neededFor',
      'itemsByGroup',
      'readyToStart',
      'blockedItems',
      'waitingOnOwner',
      'itemHistory',
      'availableTemplates',
      'seedGroups',
      'addGroup',
      'removeGroup',
      'renameGroup',
      'addItem',
      'proposeItem',
      'acceptItem',
      'updateItem',
      'setStatus',
      'removeItem',
      'addBlocker',
      'removeBlocker',
      'setWaiting',
      'clearWaiting',
      'attachEvidence',
      'requestSignOff',
      'confirmSignOff',
      'linkWork',
      'unlinkWork',
      'reportLinkCompleted',
      'applyTemplate',
    ],
  },
  cli: {
    include: [
      'list',
      'get',
      'roadmapItems',
      'neededFor',
      'itemsByGroup',
      'readyToStart',
      'blockedItems',
      'waitingOnOwner',
      'itemHistory',
      'availableTemplates',
      'seedGroups',
      'addGroup',
      'removeGroup',
      'renameGroup',
      'addItem',
      'proposeItem',
      'acceptItem',
      'updateItem',
      'setStatus',
      'removeItem',
      'addBlocker',
      'removeBlocker',
      'setWaiting',
      'clearWaiting',
      'attachEvidence',
      'requestSignOff',
      'confirmSignOff',
      'linkWork',
      'unlinkWork',
      'reportLinkCompleted',
      'applyTemplate',
    ],
    skipApiCheck: true,
  },
})
export class RoadmapItemCollection extends SmrtCollection<RoadmapItem> {
  static readonly _itemClass = RoadmapItem;

  private service(): RoadmapService {
    const db = this.db as object;
    let service = services.get(db);
    if (!service) {
      service = new RoadmapService({ db: this.db });
      services.set(db, service);
    }
    return service;
  }

  /** Every item of a subject's roadmap, flat, with derived readiness. */
  @method({
    httpMethod: 'POST',
    path: 'roadmapItems',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description:
      'List all items of a subject roadmap with done, ready, blocked and waiting state.',
  })
  async roadmapItems(options: Subject) {
    return this.service().listItems(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Everything an item needs, flattened, with counts and a go/no-go. */
  @method({
    httpMethod: 'POST',
    path: 'neededFor',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description:
      'List every transitive requirement of an item once, with counts and a go/no-go.',
  })
  async neededFor(options: { itemId: string }) {
    return this.service().neededFor(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
    );
  }

  /** The roadmap by group, with counts per group. */
  @method({
    httpMethod: 'POST',
    path: 'itemsByGroup',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description: 'List a subject roadmap by group with counts.',
  })
  async itemsByGroup(options: Subject) {
    return this.service().itemsByGroup(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Items that can be started now. */
  @method({
    httpMethod: 'POST',
    path: 'readyToStart',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description: 'List items that are ready to start.',
  })
  async readyToStart(options: Subject) {
    return this.service().readyToStart(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Items held back by an unfinished requirement. */
  @method({
    httpMethod: 'POST',
    path: 'blockedItems',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description: 'List blocked items with the item blocking each.',
  })
  async blockedItems(options: Subject) {
    return this.service().blockedItems(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Items waiting on the owner outside the roadmap. */
  @method({
    httpMethod: 'POST',
    path: 'waitingOnOwner',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description: 'List items waiting on the owner.',
  })
  async waitingOnOwner(options: Subject) {
    return this.service().waitingOnOwner(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Who changed what, newest first. */
  @method({
    httpMethod: 'POST',
    path: 'itemHistory',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description: 'List the change history of a roadmap or one item.',
  })
  async itemHistory(options: Subject & { itemId?: string; limit?: number }) {
    return this.service().history(
      await resolveAmbientActor({ db: this.db }),
      options,
      options,
    );
  }

  /** Templates that can be applied. */
  @method({
    httpMethod: 'POST',
    path: 'availableTemplates',
    effect: 'read',
    idempotent: true,
    openWorld: false,
    description: 'List the roadmap templates that can be applied.',
  })
  async availableTemplates(_options: Record<string, never> = {}) {
    await resolveAmbientActor({ db: this.db });
    return this.service().availableTemplates();
  }

  /** Seed the default groups for a subject. */
  @method({
    httpMethod: 'POST',
    path: 'seedGroups',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Create the default groups for a subject roadmap.',
  })
  async seedGroups(options: Subject) {
    return this.service().seedGroups(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Add a custom group. */
  @method({
    httpMethod: 'POST',
    path: 'addGroup',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description: 'Add a custom group to a subject roadmap.',
  })
  async addGroup(
    options: Subject & { key: string; name: string; sortOrder?: number },
  ) {
    return this.service().addGroup(
      await resolveAmbientActor({ db: this.db }),
      options,
      options,
    );
  }

  /** Remove an empty group. */
  @method({
    httpMethod: 'POST',
    path: 'removeGroup',
    effect: 'destructive',
    idempotent: false,
    openWorld: false,
    description: 'Remove an empty group from a subject roadmap.',
  })
  async removeGroup(options: Subject & { key: string }) {
    await this.service().removeGroup(
      await resolveAmbientActor({ db: this.db }),
      options,
      options.key,
    );
    return { removed: options.key };
  }

  /** Rename a group, keeping its key and items. */
  @method({
    httpMethod: 'POST',
    path: 'renameGroup',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Rename a group of a subject roadmap; its key and items stay.',
  })
  async renameGroup(options: Subject & { key: string; name: string }) {
    return this.service().renameGroup(
      await resolveAmbientActor({ db: this.db }),
      options,
      options.key,
      options.name,
    );
  }

  /** Add an item. */
  @method({
    httpMethod: 'POST',
    path: 'addItem',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description: 'Add an item to a subject roadmap, in exactly one group.',
  })
  async addItem(options: AddItemAction) {
    return this.service().addItem(
      await resolveAmbientActor({ db: this.db }),
      options,
      options,
    );
  }

  /** Propose an item (status `proposed`). */
  @method({
    httpMethod: 'POST',
    path: 'proposeItem',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description:
      'Propose a roadmap item. It stays proposed: never ready, never blocking, never required, until accepted.',
  })
  async proposeItem(options: Omit<AddItemAction, 'status'>) {
    return this.service().proposeItem(
      await resolveAmbientActor({ db: this.db }),
      options,
      options,
    );
  }

  /** Accept a proposed item. */
  @method({
    httpMethod: 'POST',
    path: 'acceptItem',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Accept a proposed roadmap item; it becomes not_started.',
  })
  async acceptItem(options: { itemId: string; note?: string }) {
    return this.service().acceptItem(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.note,
    );
  }

  /** Edit an item's title, summary, group, position or flags. */
  @method({
    httpMethod: 'POST',
    path: 'updateItem',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Edit a roadmap item (not its status).',
  })
  async updateItem(options: UpdateItemAction) {
    return this.service().updateItem(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options,
    );
  }

  /** Set an item's status, including reopening. */
  @method({
    httpMethod: 'POST',
    path: 'setStatus',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Set an item status. Only a person can close an item that needs owner sign-off.',
  })
  async setStatus(options: {
    itemId: string;
    status: RoadmapItemStatus;
    note?: string;
  }) {
    return this.service().setStatus(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.status,
      options.note,
    );
  }

  /** Remove an item nothing depends on. */
  @method({
    httpMethod: 'POST',
    path: 'removeItem',
    effect: 'destructive',
    idempotent: false,
    openWorld: false,
    description: 'Remove a roadmap item that no other item is blocked by.',
  })
  async removeItem(options: { itemId: string }) {
    await this.service().removeItem(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
    );
    return { removed: options.itemId };
  }

  /** Block an item on another. */
  @method({
    httpMethod: 'POST',
    path: 'addBlocker',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Make an item blocked by another item. Cycles and self-links are refused.',
  })
  async addBlocker(options: { itemId: string; blockedByItemId: string }) {
    return this.service().addBlocker(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.blockedByItemId,
    );
  }

  /** Remove a blocked-by link. */
  @method({
    httpMethod: 'POST',
    path: 'removeBlocker',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description: 'Remove a blocked-by link between two items.',
  })
  async removeBlocker(options: { itemId: string; blockedByItemId: string }) {
    return this.service().removeBlocker(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.blockedByItemId,
    );
  }

  /** Record a wait on the owner outside the roadmap. */
  @method({
    httpMethod: 'POST',
    path: 'setWaiting',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Record that an item is waiting on the owner, with a note.',
  })
  async setWaiting(options: { itemId: string; note: string; owner?: string }) {
    return this.service().setWaiting(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      {
        note: options.note,
        owner: options.owner,
      },
    );
  }

  /** Clear the wait on the owner. */
  @method({
    httpMethod: 'POST',
    path: 'clearWaiting',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Clear the wait on the owner from an item.',
  })
  async clearWaiting(options: { itemId: string }) {
    return this.service().clearWaiting(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
    );
  }

  /** Attach evidence to an item. */
  @method({
    httpMethod: 'POST',
    path: 'attachEvidence',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description: 'Attach evidence or a note to a roadmap item.',
  })
  async attachEvidence(options: { itemId: string; evidence: string }) {
    return this.service().attachEvidence(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.evidence,
    );
  }

  /** Ask the owner to sign an item off. */
  @method({
    httpMethod: 'POST',
    path: 'requestSignOff',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Ask the owner to sign an item off, with optional evidence. Does not complete it.',
  })
  async requestSignOff(options: { itemId: string; evidence?: string }) {
    return this.service().requestSignOff(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.evidence,
    );
  }

  /** Confirm owner sign-off; people only. */
  @method({
    httpMethod: 'POST',
    path: 'confirmSignOff',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Confirm owner sign-off and complete the item. Only a person can do this.',
  })
  async confirmSignOff(options: { itemId: string; note?: string }) {
    return this.service().confirmSignOff(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options.note,
    );
  }

  /** Link an item to outside work. */
  @method({
    httpMethod: 'POST',
    path: 'linkWork',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description: 'Link a roadmap item to a work record by type and id.',
  })
  async linkWork(options: {
    itemId: string;
    externalType: string;
    externalId: string;
  }) {
    return this.service().linkWork(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options,
    );
  }

  /** Remove a work link. */
  @method({
    httpMethod: 'POST',
    path: 'unlinkWork',
    effect: 'write',
    idempotent: false,
    openWorld: false,
    description: 'Remove the link between a roadmap item and a work record.',
  })
  async unlinkWork(options: {
    itemId: string;
    externalType: string;
    externalId: string;
  }) {
    return this.service().unlinkWork(
      await resolveAmbientActor({ db: this.db }),
      options.itemId,
      options,
    );
  }

  /** The Work side reports a linked record finished. */
  @method({
    httpMethod: 'POST',
    path: 'reportLinkCompleted',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Report that a linked work record finished; items whose links are all done complete.',
  })
  async reportLinkCompleted(options: {
    externalType: string;
    externalId: string;
    completed?: boolean;
  }) {
    return this.service().reportLinkCompleted(
      await resolveAmbientActor({ db: this.db }),
      options,
    );
  }

  /** Seed a template onto a subject, once. */
  @method({
    httpMethod: 'POST',
    path: 'applyTemplate',
    effect: 'write',
    idempotent: true,
    openWorld: false,
    description:
      'Apply a named template of groups, items and links to a subject roadmap, idempotently.',
  })
  async applyTemplate(options: Subject & { templateKey: string }) {
    return this.service().applyTemplate(
      await resolveAmbientActor({ db: this.db }),
      options,
      options.templateKey,
    );
  }
}
