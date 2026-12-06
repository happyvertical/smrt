import type { FactContentRelationship } from '@happyvertical/smrt-facts';
import type { ContentCorrectionType } from '../content-governance.js';
import { L } from './i18n.remaining.js';
import { M } from './i18n.tools.js';

const relationshipLabels = {
  supports: L['content.token.supports'],
  contradicts: L['content.token.contradicts'],
  referenced_in: L['content.token.referenced_in'],
  related: L['content.token.related'],
  extracted_from: M['content.transparency_report.extracted_relationship'],
} satisfies Record<FactContentRelationship, string>;

const snapshotLabels = {
  preview: M['content.transparency_report.preview_snapshot'],
  published: L['content.token.published'],
};

const correctionLabels = {
  fact: M['content.corrections_tool.type_fact'],
  safety: L['content.token.safety'],
  copy: M['content.corrections_tool.type_copy'],
  custom: L['content.token.custom'],
} satisfies Record<ContentCorrectionType, string>;

function caption(
  labels: Record<string, string>,
  value: string,
  translate: (key: string) => string,
): string {
  return Object.hasOwn(labels, value) ? translate(labels[value]) : value;
}

export function transparencyRelationshipCaption(
  value: string | null | undefined,
  translate: (key: string) => string,
): string {
  return value
    ? caption(relationshipLabels, value, translate)
    : translate(M['content.transparency_report.linked_relationship']);
}

export function transparencySnapshotCaption(
  value: string | null | undefined,
  translate: (key: string) => string,
): string {
  return caption(snapshotLabels, value ?? '', translate);
}

export function correctionTypeCaption(
  value: string | null | undefined,
  translate: (key: string) => string,
): string {
  return caption(correctionLabels, value ?? '', translate);
}
