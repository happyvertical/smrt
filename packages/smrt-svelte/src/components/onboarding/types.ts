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
  recipes: {
    id: string;
    label: string;
    reason: string;
    selected: boolean;
    /** Part of the app before this review. */
    inUse?: boolean;
    /** In use, and at least one of its lists has a record. */
    holdsRecords?: boolean;
  }[];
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
export type OnboardingAiOperation = 'interpret' | 'revise';

export interface OnboardingAiDisclosure {
  consentId: string;
  operation: OnboardingAiOperation;
  destination: {
    provider: string;
    model: string;
    route: string;
    offDevice: boolean;
  };
  messages: { role: 'system' | 'user'; content: string }[];
}

export interface OnboardingState extends OnboardingProgress {
  revision: string;
  templates: OnboardingTemplate[];
  proposal?: OnboardingProposal | null;
  /** An explicitly selected model is available for draft design. */
  revisionAvailable?: boolean;
  revisionUnavailableReason?: 'cli_unsupported' | 'engine_unavailable';
  /** Returned only when preparing a single AI action. */
  aiDisclosure?: OnboardingAiDisclosure;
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
  | { action: 'prepare_ai'; operation: OnboardingAiOperation; note?: string }
  | { action: 'cancel_ai'; consentId: string }
  | {
      action: 'confirm_ai';
      operation: OnboardingAiOperation;
      consentId: string;
      note?: string;
    }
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

/** Speech files this computer would have to download before it can take dictation. */
export interface DictationSetup {
  /** `needed`: ask first. `failed`: asked for, and still not here. */
  state: 'needed' | 'downloading' | 'failed';
  /** The language's name, as the person reads it. */
  language: string;
  /** Called only when the person presses the button. */
  download: () => void;
}
