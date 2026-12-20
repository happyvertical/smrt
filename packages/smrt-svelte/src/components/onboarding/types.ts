import type { AssistantApprovalView } from '@happyvertical/smrt-chat/assistant-turn';

export interface OnboardingProgress {
  step: 'welcome' | 'ai' | 'template' | 'done';
  completed: boolean;
  rerunning: boolean;
  selected: string | null;
  approvalId: string | null;
}
export interface OnboardingTemplate {
  id: string;
  name: string;
  description: string;
  lists: string[];
  missing: string[];
}
/** Owner-reviewed workbook-derived composition. Legacy callers can omit it. */
export interface OnboardingProposal {
  id: string;
  uploadId: string | null;
  sourceDigest: string | null;
  sourceAvailable: boolean;
  title: string;
  recipes: { id: string; label: string; reason: string; selected: boolean }[];
  evidence: {
    recipeId: string;
    sheet: string;
    headerRow: number;
    headers: string[];
    reason: string;
  }[];
  uncertainties: string[];
  mappingHints: {
    sheet: string;
    headerRow: number;
    role: 'stock' | 'sales' | 'advisory';
    recipeId: string;
    fields: Record<string, number>;
    missing: string[];
    availableColumns: { column: number; header: string }[];
  }[];
}
export interface OnboardingState extends OnboardingProgress {
  revision: string;
  templates: OnboardingTemplate[];
  proposal?: OnboardingProposal | null;
  /** An explicitly selected, authorized local model may revise the proposal. */
  revisionAvailable?: boolean;
  preview: null | {
    id: string;
    previewToken: string;
    revision: number;
    before: string[];
    after: string[];
  };
  approval: AssistantApprovalView | null;
}
export type OnboardingAction =
  | {
      action:
        | 'welcome'
        | 'continue'
        | 'skip'
        | 'back'
        | 'apply'
        | 'restart'
        | 'cancel';
    }
  | { action: 'preview'; id: string }
  | { action: 'propose'; uploadId: string }
  | { action: 'blank' }
  | { action: 'revise'; note: string }
  | {
      action: 'edit';
      recipeIds: string[];
      mappingHints?: Array<
        Pick<
          OnboardingProposal['mappingHints'][number],
          'sheet' | 'headerRow' | 'role' | 'recipeId' | 'fields'
        >
      >;
    };
export interface OnboardingClient {
  state(signal?: AbortSignal): Promise<OnboardingState>;
  change(
    change: OnboardingAction,
    revision: string,
    signal?: AbortSignal,
  ): Promise<OnboardingState>;
}
