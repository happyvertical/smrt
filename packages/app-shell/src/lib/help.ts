import type { LocalInferenceTarget } from '@happyvertical/smrt-desktop/local-inference';

export const LOCAL_HELP_TARGET_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export type LocalHelpBlock = 'qualification-required';

export interface HelpTargetCatalog {
  defaultTargetId: string | null;
  targets: (LocalInferenceTarget &
    (
      | { state: 'check-on-ask' }
      | { state: 'unavailable'; action: LocalHelpBlock }
    ))[];
}

export const MAX_HELP_QUESTION = 512;

export interface HelpExcerpt {
  chapterTitle: string;
  heading: string;
  quote: string;
  url: string;
}

export type HelpReply =
  | { status: 'answer'; excerpts: HelpExcerpt[] }
  | {
      status: 'no-coverage' | 'failed' | 'incomplete' | 'timeout' | 'cancelled';
    }
  | {
      status: 'unavailable';
      action:
        | LocalHelpBlock
        | 'browse-help'
        | 'install-model'
        | 'wait'
        | 'enable-apple-intelligence';
    };
