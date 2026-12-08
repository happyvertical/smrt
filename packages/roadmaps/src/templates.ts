/**
 * Roadmap templates: named sets of groups, items and "blocked by" links that
 * `RoadmapService.applyTemplate` seeds onto a subject, once, keyed by the
 * template and item keys.
 *
 * @packageDocumentation
 */

import { requirementsMap, wouldCreateCycle } from './graph.js';
import { DEFAULT_ROADMAP_GROUPS, RoadmapError } from './types.js';

const KEY_RE = /^[a-z][a-z0-9_.-]{0,63}$/;

/** One item of a template. */
export interface RoadmapTemplateItem {
  /** Key unique inside the template; the idempotency key with the template key. */
  key: string;
  /** Item title. */
  title: string;
  /** Item description. */
  summary?: string;
  /** Group key; a default group or one the template declares. */
  group: string;
  /** Mark the item as a milestone. */
  isMilestone?: boolean;
  /** Only a person may complete the item. */
  needsOwnerSignOff?: boolean;
  /** Keys of template items this one is blocked by. */
  requires?: string[];
}

/** A named, reusable roadmap. */
export interface RoadmapTemplate {
  /** Template key, unique per process. */
  key: string;
  /** Display name. */
  name: string;
  /** Groups beyond the default set. */
  groups?: { key: string; name: string }[];
  /** Items in list order. */
  items: RoadmapTemplateItem[];
}

const templates = new Map<string, RoadmapTemplate>();

/**
 * Validate and register a template. Refuses duplicate keys, unknown groups
 * or requirements, and requirement cycles (self-links included), so a
 * registered template can always be applied.
 */
export function defineRoadmapTemplate(
  template: RoadmapTemplate,
): RoadmapTemplate {
  const bad = (message: string): never => {
    throw new RoadmapError(
      'ROADMAP_INVALID',
      `Template ${template.key}: ${message}`,
    );
  };
  if (!KEY_RE.test(template.key)) bad('key must be lower-case dotted words.');
  if (templates.has(template.key)) bad('already defined.');
  const groups = new Set<string>(DEFAULT_ROADMAP_GROUPS.map((g) => g.key));
  for (const group of template.groups ?? []) {
    if (!KEY_RE.test(group.key) || !group.name.trim())
      bad(`group ${group.key} is invalid.`);
    groups.add(group.key);
  }
  const keys = new Set<string>();
  for (const item of template.items) {
    if (!KEY_RE.test(item.key)) bad(`item key ${item.key} is invalid.`);
    if (keys.has(item.key)) bad(`item key ${item.key} is repeated.`);
    if (!item.title.trim()) bad(`item ${item.key} needs a title.`);
    if (!groups.has(item.group))
      bad(`item ${item.key} is in unknown group ${item.group}.`);
    keys.add(item.key);
  }
  const accepted: { itemId: string; blockedByItemId: string }[] = [];
  for (const item of template.items) {
    for (const required of item.requires ?? []) {
      if (!keys.has(required))
        bad(`item ${item.key} requires unknown item ${required}.`);
      if (wouldCreateCycle(item.key, required, requirementsMap(accepted)))
        bad(`item ${item.key} requiring ${required} makes a cycle.`);
      accepted.push({ itemId: item.key, blockedByItemId: required });
    }
  }
  const frozen = structuredClone(template);
  templates.set(frozen.key, frozen);
  return frozen;
}

/** A registered template by key, or `undefined`. */
export function getRoadmapTemplate(key: string): RoadmapTemplate | undefined {
  return templates.get(key);
}

/** Every registered template. */
export function listRoadmapTemplates(): RoadmapTemplate[] {
  return [...templates.values()];
}

/** Remove a template (tests and hot reload). */
export function unregisterRoadmapTemplate(key: string): void {
  templates.delete(key);
}

/** A small launch checklist shipped as an example and a default. */
export const LAUNCH_READINESS_TEMPLATE = defineRoadmapTemplate({
  key: 'launch-readiness',
  name: 'Launch readiness',
  items: [
    {
      key: 'product-ready',
      title: 'Product works end to end',
      group: 'product',
    },
    {
      key: 'brand-ready',
      title: 'Name, logo and brand basics settled',
      group: 'design',
    },
    {
      key: 'terms-ready',
      title: 'Terms and privacy policy published',
      group: 'legal',
      needsOwnerSignOff: true,
    },
    {
      key: 'payments-ready',
      title: 'Payments and taxes set up',
      group: 'financial',
    },
    {
      key: 'support-ready',
      title: 'Support channel and help pages live',
      group: 'support',
    },
    {
      key: 'announce-ready',
      title: 'Launch announcement drafted',
      group: 'marketing',
    },
    {
      key: 'monitoring-ready',
      title: 'Monitoring and backups in place',
      group: 'operations',
    },
    {
      key: 'launch',
      title: 'Launch',
      summary: 'Everything above is done or not applicable.',
      group: 'operations',
      isMilestone: true,
      needsOwnerSignOff: true,
      requires: [
        'product-ready',
        'brand-ready',
        'terms-ready',
        'payments-ready',
        'support-ready',
        'announce-ready',
        'monitoring-ready',
      ],
    },
  ],
});
