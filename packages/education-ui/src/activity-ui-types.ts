import type {
  ActivityAnswer,
  ActivityDefinition,
  ActivityEvaluation,
  ActivityTeachingMaterial,
} from '@happyvertical/smrt-education/activity';
import type { Snippet } from 'svelte';

export type ActivityMode = 'learner' | 'preview' | 'review';

export type ActivityFigure = NonNullable<
  NonNullable<ActivityDefinition['context']>['figure']
>;

export interface ActivityPaperProps {
  definition: ActivityDefinition;
  prompt: string;
  renderAsset?: Snippet<[ActivityFigure]>;
}

export interface ActivityFeedback {
  outcome: ActivityEvaluation | 'error';
  message?: string;
}

export interface ActivityEffectContext {
  answer: ActivityAnswer | null;
  feedback?: ActivityFeedback;
  progress?: { current: number; total: number };
}

export interface ActivityPlayerProps extends ActivityPaperProps {
  answer: ActivityAnswer | null;
  /** Change this when the active question revision or lesson position changes. */
  activityKey?: string;
  mode?: ActivityMode;
  pending?: boolean;
  feedback?: ActivityFeedback;
  hints?: readonly string[];
  workedSolution?: string;
  progress?: { current: number; total: number };
  quiet?: boolean;
  reducedMotion?: boolean;
  visualUnavailable?: boolean;
  focusPrompt?: boolean;
  onanswer?: (answer: ActivityAnswer | null) => void;
  oncheck?: (answer: ActivityAnswer) => void;
  oncontinue?: () => void;
  onhint?: () => void;
  /** Decorative only. Mounts for the active question when effects are allowed. */
  renderEffect?: Snippet<[ActivityEffectContext]>;
}

export interface ActivityDraft {
  definition: ActivityDefinition;
  prompt: string;
  teachingMaterial?: ActivityTeachingMaterial;
}

export interface ActivityAuthoringProps {
  draft?: ActivityDraft;
  /** Receives a validated draft on mount and edits, or null while the draft is invalid. */
  ondraft?: (draft: ActivityDraft | null) => void;
  renderAsset?: Snippet<[ActivityFigure]>;
  /** Hosts can wrap the local learner and review previews in their theme. */
  renderPreview?: Snippet<[definition: ActivityDefinition, preview: Snippet]>;
}
