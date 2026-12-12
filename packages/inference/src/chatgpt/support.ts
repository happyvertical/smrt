import { spawn } from 'node:child_process';
import {
  type InferenceTranslate,
  knownInferenceText,
} from '../i18n/presentation.js';
import { isChatGPTAuthorizationUrl } from './connection.js';
import {
  type ChatGPTPlanFailureKind,
  classifyChatGPTPlanFailure,
} from './resolver.js';

/** The command that opens `url` in the system browser on `platform`. */
export function browserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; verbatim?: boolean } {
  if (platform === 'darwin') return { command: 'open', args: [url] };
  if (platform === 'win32')
    // `&` and `%` need the URL quoted for cmd.exe; `""` is start's title.
    return {
      command: 'cmd',
      args: ['/c', 'start', '""', `"${url}"`],
      verbatim: true,
    };
  return { command: 'xdg-open', args: [url] };
}

export type SpawnLike = (
  command: string,
  args: string[],
  options: {
    detached: boolean;
    stdio: 'ignore';
    windowsVerbatimArguments?: boolean;
  },
) => {
  unref(): void;
  once(event: 'error', listener: () => void): unknown;
  /** Adapters without an exit status cannot confirm a successful launch. */
  on?(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
};

const BROWSER_OPEN_TIMEOUT_MS = 3000;

/**
 * Open OpenAI's sign-in page in the system browser from the app process (the
 * desktop wrapper has no browser of its own to hand a link to). Refuses any
 * address that is not https on OpenAI's host, before anything is spawned.
 * Acknowledges a launch only when the opener exits cleanly before its deadline.
 */
export async function openSystemBrowser(
  url: string,
  deps: {
    platform?: NodeJS.Platform;
    spawn?: SpawnLike;
    translate?: InferenceTranslate;
  } = {},
): Promise<boolean> {
  if (!isChatGPTAuthorizationUrl(url))
    throw new Error(
      knownInferenceText(
        'Only the ChatGPT sign-in page can be opened.',
        deps.translate,
      ),
    );
  const { command, args, verbatim } = browserCommand(url, deps.platform);
  const run = deps.spawn ?? spawn;
  return new Promise<boolean>((resolve) => {
    let timeout: NodeJS.Timeout | undefined;
    function finish(opened: boolean) {
      clearTimeout(timeout);
      resolve(opened);
    }

    try {
      const child = run(command, args, {
        detached: true,
        stdio: 'ignore',
        ...(verbatim ? { windowsVerbatimArguments: true } : {}),
      });
      // Some openers run the browser directly. Keep the child detached even
      // after the deadline so a slow launch can still complete.
      timeout = setTimeout(() => finish(false), BROWSER_OPEN_TIMEOUT_MS);
      // Keep handling errors even if the deadline already expired.
      child.once('error', () => finish(false));
      child.unref();
      if (child.on) {
        child.on('exit', (code, signal) =>
          finish(code === 0 && signal === null),
        );
      } else {
        finish(false);
      }
    } catch {
      finish(false);
    }
  });
}

/** What the dock shows for a plan failure. No provider text, no ids. */
export interface ChatGPTFailureNote {
  code: string;
  message: string;
  action?: { label: string; href: string };
}

const NOTES: Record<
  Exclude<ChatGPTPlanFailureKind, 'other'>,
  ChatGPTFailureNote
> = {
  usage_limit: {
    code: 'chatgpt_usage_limit',
    message:
      'Your ChatGPT plan has reached its usage limit. Try again later, or check ChatGPT Settings, Usage.',
  },
  session_revoked: {
    code: 'chatgpt_session_revoked',
    message:
      'Your ChatGPT sign-in is no longer valid. Sign in again to keep using the assistant.',
  },
  workspace: {
    code: 'chatgpt_workspace',
    message:
      'This ChatGPT account or workspace is not allowed to be used here. Sign in with another account.',
  },
  unavailable: {
    code: 'chatgpt_unavailable',
    message:
      'ChatGPT plan use is not available right now. You are still signed in. Try again in a moment.',
  },
  unsupported_capability: {
    code: 'chatgpt_unsupported',
    message:
      'The assistant sent something ChatGPT plan use does not allow, so nothing was done. This is a fault in the app, not your account.',
  },
};

/** The dock note for a ChatGPT plan failure, else `undefined` (not one). */
export function chatgptFailureNote(
  error: unknown,
  settingsHref?: string,
  translate?: InferenceTranslate,
): ChatGPTFailureNote | undefined {
  const kind = classifyChatGPTPlanFailure(error);
  if (kind === 'other') return undefined;
  const note = NOTES[kind];
  return {
    ...note,
    message: knownInferenceText(note.message, translate),
    ...(settingsHref && (kind === 'session_revoked' || kind === 'workspace')
      ? {
          action: {
            label: knownInferenceText('Sign in again', translate),
            href: settingsHref,
          },
        }
      : {}),
  };
}
