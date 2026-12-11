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
        | 'browse-help'
        | 'install-model'
        | 'wait'
        | 'enable-apple-intelligence';
    };
