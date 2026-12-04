/**
 * Serializable view types for the support Svelte surfaces.
 *
 * Components take plain view objects (not model instances) so hosts can pass
 * data across the server/client boundary; `toSupportCaseView` /
 * `toCaseTimelineItemView` adapt the models. Explicit interfaces (not inline
 * intersections) keep Svelte 5 prop type evaluation cheap.
 */

import type { TimeEntryApprovalView } from '@happyvertical/smrt-timesheets/svelte';
import type { ServiceTimeEntry } from '../models/service-time-entry.js';
import type { SupportCase } from '../models/support-case.js';
import type { SupportCaseEvent } from '../models/support-case-event.js';
import type { SupportInteraction } from '../models/support-interaction.js';
import type { SupportServiceTarget } from '../models/support-service-target.js';
import type { SupportCharge } from '../models/support-settlement.js';
import type { CaseTimelineItem } from '../services/support-case-service.js';
import type {
  SupportChannelKind,
  SupportInteractionDirection,
} from '../types.js';

export interface SupportCaseView {
  id: string;
  caseNumber: string;
  subject: string;
  status: string;
  priority: string;
  severity: string;
  /** Presentation provenance set by the Support case adapter. */
  severityCaption?: { kind: 'literal'; caption: string } | { kind: 'stock' };
  channelKind: string;
  clientProfileId: string | null;
  projectId: string | null;
  requesterKey?: string | null;
  assignedSpecialistId: string | null;
  assignedSpecialistName: string | null;
  reopenCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  resolutionSummary: string;
}

export interface CaseTimelineItemView {
  kind: 'interaction' | 'event';
  occurredAt: string;
  actorKind: string;
  summary: string;
  /** Set by the Support timeline adapter when both terms are stock enums. */
  stockInteractionSummary?: true;
  body: string;
  direction: string | null;
  channelKind: string | null;
  eventType: string | null;
}

export interface SupportWorkLinkView {
  id: string;
  linkKind: string;
  targetLabel: string;
  externalUrl: string;
  status: string;
}

/**
 * View shape for a Service Time Entry in approval/review surfaces: the shared
 * `TimeEntryApprovalView` from smrt-timesheets (whose first eight fields match
 * the presentation `TimeEntry` contract) plus the support case.
 */
export interface SupportTimeEntryView extends TimeEntryApprovalView {
  caseId: string | null;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const stockSeverityCodes = ['sev1', 'sev2', 'sev3', 'sev4'];

function resolveSeverityCaption(
  supportCase: SupportCase,
): SupportCaseView['severityCaption'] {
  const { severity } = supportCase;
  const { severityDefinitions } = supportCase.getPlanSnapshot();
  if (
    severityDefinitions &&
    typeof severityDefinitions === 'object' &&
    !Array.isArray(severityDefinitions) &&
    Object.keys(severityDefinitions).length > 0
  ) {
    const vocabulary = severityDefinitions as Record<string, unknown>;
    const definition = Object.hasOwn(vocabulary, severity)
      ? vocabulary[severity]
      : undefined;
    if (
      definition &&
      typeof definition === 'object' &&
      Object.hasOwn(definition, 'label') &&
      'label' in definition &&
      typeof definition.label === 'string'
    ) {
      return { kind: 'literal', caption: definition.label };
    }
    return undefined;
  }
  if (stockSeverityCodes.includes(severity)) {
    return { kind: 'stock' };
  }
}

const stockInteractionDirections: readonly SupportInteractionDirection[] = [
  'inbound',
  'outbound',
  'internal',
];
const stockInteractionChannels: readonly SupportChannelKind[] = [
  'chat',
  'email',
  'phone',
  'voice',
  'web',
  'api',
];

/** Adapt a SupportCase model to the queue/detail view shape. */
export function toSupportCaseView(
  supportCase: SupportCase,
  options: { assignedSpecialistName?: string | null } = {},
): SupportCaseView {
  const severityCaption = resolveSeverityCaption(supportCase);
  return {
    id: supportCase.id ?? '',
    caseNumber: supportCase.caseNumber,
    subject: supportCase.subject,
    status: supportCase.status,
    priority: supportCase.priority,
    severity: supportCase.severity,
    ...(severityCaption ? { severityCaption } : {}),
    channelKind: supportCase.channelKind,
    clientProfileId: supportCase.clientProfileId,
    projectId: supportCase.projectId,
    requesterKey: supportCase.requesterKey ?? null,
    assignedSpecialistId: supportCase.assignedSpecialistId,
    assignedSpecialistName: options.assignedSpecialistName ?? null,
    reopenCount: supportCase.reopenCount,
    createdAt: toIso(supportCase.created_at as Date | undefined),
    updatedAt: toIso(supportCase.updated_at as Date | undefined),
    resolutionSummary: supportCase.resolutionSummary,
  };
}

/** Adapt one merged timeline item (interaction or event) to its view. */
export function toCaseTimelineItemView(
  item: CaseTimelineItem,
): CaseTimelineItemView {
  if (item.kind === 'interaction' && item.interaction) {
    const interaction = item.interaction as SupportInteraction;
    const { direction, channelKind } = interaction;
    const stockSummary =
      stockInteractionDirections.includes(direction) &&
      stockInteractionChannels.includes(channelKind);
    return {
      kind: 'interaction',
      occurredAt: toIso(interaction.occurredAt) ?? '',
      actorKind: interaction.actorKind,
      summary: [direction, channelKind].filter(Boolean).join(' '),
      ...(stockSummary ? { stockInteractionSummary: true } : {}),
      body: interaction.body,
      direction,
      channelKind,
      eventType: null,
    };
  }
  const event = item.event as SupportCaseEvent;
  return {
    kind: 'event',
    occurredAt: toIso(event.occurredAt) ?? '',
    actorKind: event.actorKind,
    summary: event.summary,
    body: '',
    direction: null,
    channelKind: null,
    eventType: event.eventType,
  };
}

/**
 * Map a case status onto smrt-ui `StatusBadge`'s default color-scheme keys
 * (`active` | `inactive` | `pending` | `error` | `success` | `warning`); pass
 * the real status as the badge `label`.
 */
export function caseStatusBadgeKey(status: string): string {
  switch (status) {
    case 'new':
    case 'triaged':
      return 'pending';
    case 'assigned':
    case 'in_progress':
      return 'active';
    case 'waiting_on_client':
      return 'warning';
    case 'escalated':
      return 'error';
    case 'resolved':
      return 'success';
    case 'closed':
      return 'inactive';
    default:
      return 'pending';
  }
}

/** Map a case priority onto `StatusBadge` default color-scheme keys. */
export function priorityBadgeKey(priority: string): string {
  switch (priority) {
    case 'urgent':
      return 'error';
    case 'high':
      return 'warning';
    case 'low':
      return 'inactive';
    default:
      return 'active';
  }
}

// Moved to smrt-timesheets with `TimeEntryApprovalQueue` (#3288).
export { timeEntryStatusBadgeKey } from '@happyvertical/smrt-timesheets/svelte';

/** Human-readable label for a snake_case status value. */
export function humanizeStatus(value: string): string {
  return (value ?? '').replace(/_/g, ' ');
}

/** Adapt a ServiceTimeEntry model (plus its optional charge) to the view. */
export function toSupportTimeEntryView(
  entry: ServiceTimeEntry,
  opts: { charge?: SupportCharge | null; workerName?: string | null } = {},
): SupportTimeEntryView {
  const startIso = toIso(
    entry.startedAt ?? (entry.created_at as Date | string | undefined) ?? null,
  );
  const view: SupportTimeEntryView = {
    id: entry.id ?? '',
    date: startIso ? startIso.slice(0, 10) : '',
    hours: entry.durationHours(),
    description: entry.description,
    status: entry.status,
    source: entry.source,
    participantKind: entry.participantKind,
    caseId: entry.caseId,
  };
  if (opts.charge) {
    view.amount = opts.charge.amount;
    view.currency = opts.charge.currency;
    const hourlyRate = opts.charge.getRateSnapshot().hourlyRate;
    if (typeof hourlyRate === 'number') {
      view.hourlyRate = hourlyRate;
    }
  }
  if (opts.workerName) {
    view.workerName = opts.workerName;
  }
  return view;
}

/** Serializable Service Target clock view for `TargetList` (#1929). */
export interface ServiceTargetView {
  id: string;
  targetType: string;
  cycle: number;
  status: string;
  severity: string;
  baseMinutes: number;
  startedAt: string | null;
  dueAt: string | null;
  satisfiedAt: string | null;
  breachedAt: string | null;
  /** Whether the clock is currently frozen by the plan's pause rules. */
  paused: boolean;
}

/** Adapt a SupportServiceTarget model to the `TargetList` view shape. */
export function toServiceTargetView(
  target: SupportServiceTarget,
): ServiceTargetView {
  return {
    id: target.id ?? '',
    targetType: target.targetType,
    cycle: target.cycle,
    status: target.status,
    severity: target.severity,
    baseMinutes: target.baseMinutes,
    startedAt: toIso(target.startedAt),
    dueAt: toIso(target.dueAt),
    satisfiedAt: toIso(target.satisfiedAt),
    breachedAt: toIso(target.breachedAt),
    paused: target.status === 'paused',
  };
}

/**
 * Map a Service Target status onto smrt-ui `StatusBadge` default
 * color-scheme keys: running/paused clocks read as attention-colored,
 * satisfied as success, breached as error.
 */
export function targetStatusBadgeKey(status: string): string {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'paused':
      return 'warning';
    case 'satisfied':
      return 'success';
    case 'breached':
      return 'error';
    case 'cancelled':
      return 'inactive';
    default:
      return 'pending';
  }
}

/**
 * Serializable ranked-specialist view for `RoutingRationale` (#1929) —
 * mirrors the routing service's `RankedSpecialist` result shape.
 */
export interface RankedSpecialistView {
  specialistId: string;
  displayName: string;
  score: number;
  eligible: boolean;
  factors: Record<string, number | string | boolean>;
}
