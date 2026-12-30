/** Data-only contracts shared by question authoring, review, and activity controls. */
export interface ActivityItem {
  id: string;
  label: string;
}

/** Optional position within the diagram, measured in percentages from its top left. */
export interface ActivityLocatedItem extends ActivityItem {
  point?: { x: number; y: number };
}

/** A non-empty range in the immutable passage, with an exclusive end. */
export interface ActivityPassageRange extends ActivityItem {
  /** UTF-16 offsets into ActivityDefinition.context.text. */
  start: number;
  end: number;
}

export interface ActivityGroup extends ActivityItem {
  capacity?: number;
}

export interface ActivityTextSettings {
  maxLength?: number;
}

export interface ActivityNumericSettings {
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export interface ActivityRangeSettings extends ActivityNumericSettings {
  min: number;
  max: number;
  step: number;
}

export interface ActivityChoiceSettings {
  options: ActivityItem[];
}

export type ActivityPart = ActivityItem &
  (
    | ({ kind: 'text' } & ActivityTextSettings)
    | ({ kind: 'numeric' } & ActivityNumericSettings)
    | ({ kind: 'selection' } & ActivityChoiceSettings)
  );

export interface ActivityPlacementSettings {
  items: ActivityItem[];
  groups: ActivityGroup[];
}

interface ActivitySettings {
  'short-text': ActivityTextSettings;
  'extended-writing': ActivityTextSettings;
  numeric: ActivityNumericSettings;
  symbol: ActivityChoiceSettings;
  multipart: { parts: ActivityPart[] };
  'single-choice': ActivityChoiceSettings;
  'multi-choice': ActivityChoiceSettings;
  'true-false': Record<string, never>;
  matching: { items: ActivityItem[]; targets: ActivityItem[] };
  sorting: ActivityPlacementSettings;
  sequencing: { items: ActivityItem[] };
  'word-bank': { items: ActivityItem[]; targets: ActivityItem[] };
  blanks: { items: ActivityItem[]; targets: ActivityItem[] };
  sentence: { items: ActivityItem[] };
  spelling: { items: ActivityItem[] };
  punctuation: { items: ActivityItem[]; targets: ActivityItem[] };
  highlight: { options: ActivityPassageRange[] };
  'number-line': ActivityRangeSettings;
  'fraction-bar': { segments: number };
  counters: ActivityPlacementSettings;
  'equal-groups': ActivityPlacementSettings;
  'bundles-of-ten': ActivityPlacementSettings;
  clock: ActivityRangeSettings;
  'time-strip': ActivityRangeSettings;
  'shape-placement': { items: ActivityItem[]; targets: ActivityLocatedItem[] };
  'diagram-labels': { items: ActivityItem[]; targets: ActivityLocatedItem[] };
  classification: ActivityPlacementSettings;
  'process-order': { items: ActivityItem[] };
  'map-regions': { options: ActivityLocatedItem[] };
  'map-point': { step?: number };
}

export type ActivityComponent = keyof ActivitySettings;

interface ActivityContext {
  text?: string;
  figure?: { assetId: string; alt: string };
}

interface ActivityPresentation {
  version: 1;
  componentVersion: 1;
  instructions: string;
  theme?: { id: string; revision: string };
  context?: ActivityContext;
  paper: { reference: string; instructions: string };
}

export type ActivityDefinition = {
  [Component in ActivityComponent]: ActivityPresentation & {
    component: Component;
    settings: ActivitySettings[Component];
  } & (Component extends 'highlight'
      ? { context: ActivityContext & { text: string } }
      : unknown);
}[ActivityComponent];

export type ActivityPartAnswer =
  | { kind: 'text'; text: string }
  | { kind: 'numeric'; value: number }
  | { kind: 'selection'; ids: string[] };

export type ActivityAnswer =
  | ActivityPartAnswer
  | { kind: 'multipart'; parts: Record<string, ActivityPartAnswer> }
  | { kind: 'matches'; matches: Record<string, string> }
  | { kind: 'placement'; placements: Record<string, string> }
  | { kind: 'sequence'; ids: string[] }
  | { kind: 'segments'; indices: number[] }
  | { kind: 'intervals'; intervals: { start: number; end: number }[] }
  | { kind: 'point'; x: number; y: number };

export interface ActivityTeachingMaterial {
  marking:
    | { kind: 'manual' }
    | { kind: 'accepted'; answers: ActivityAnswer[] }
    | { kind: 'group-counts'; counts: Record<string, number> };
  hints?: string[];
  workedSolution?: string;
  followUps?: {
    sameLessonQuestionRevisionId: string;
    laterQuestionRevisionId: string;
  };
}

export type ActivityEvaluation = 'correct' | 'incorrect' | 'ungraded';
