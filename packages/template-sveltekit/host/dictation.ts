import { spawn } from 'node:child_process';
import { release } from 'node:os';
import { isAbsolute } from 'node:path';
import type { RequestEvent } from '@sveltejs/kit';

/**
 * Dictation with the speech recognition already in macOS. The page records and
 * posts one WAV to this app; the desktop app's own helper
 * (`SMRT_DESKTOP_APPLE_BRIDGE`, started with `speech`) writes it down on this
 * Mac. The recording is only ever in memory: it is never saved, logged or sent
 * anywhere else, and nothing answers in the helper's place.
 */

const SAMPLE_RATE = 16_000;
const WAV_HEADER_BYTES = 44;
/** The composer stops at two minutes; the rest is slack for its clock. */
export const MAX_DICTATION_BYTES = WAV_HEADER_BYTES + 125 * SAMPLE_RATE * 2;
const MAX_REPLY_BYTES = 100 * 1024;
const MAX_TEXT_BYTES = 16 * 1024;
const MAX_JSON_BYTES = 256;
/** Below the three seconds the page waits before it goes without a microphone. */
const STATUS_WAIT_MS = 2_000;
const TRANSCRIBE_WAIT_MS = 45_000;
/** macOS keeps downloading by itself after this; the next check finds it. */
const DOWNLOAD_WAIT_MS = 15 * 60_000;
const BODY_WAIT_MS = 15_000;

type Operation = 'speech-status' | 'speech-install' | 'speech-transcribe';

/** One helper run: its reply code and, for a transcription, the words. */
export type MacSpeechHelper = (
  request: { operation: Operation; language: string },
  options: { audio?: Uint8Array; signal: AbortSignal },
) => Promise<{ code: string; text?: string }>;

/** The helper the desktop app passed in, on a Mac that can run it. */
export function desktopSpeechHelper(
  executable = process.env.SMRT_DESKTOP_APPLE_BRIDGE,
): MacSpeechHelper | null {
  // macOS 26 is Darwin 25; the helper does not load before it.
  if (
    !executable ||
    !isAbsolute(executable) ||
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    !(Number(release().split('.')[0]) >= 25)
  )
    return null;
  return (request, { audio, signal }) =>
    new Promise((resolve, reject) => {
      const failed = () => reject(new Error('The speech helper failed.'));
      if (signal.aborted) return failed();
      // No inherited environment; the recording goes only to standard input.
      const child = spawn(executable, ['speech'], {
        env: {},
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const chunks: Buffer[] = [];
      let length = 0;
      let stopped = false;
      const stop = () => {
        stopped = true;
        child.kill('SIGKILL');
      };
      signal.addEventListener('abort', stop, { once: true });
      process.once('exit', stop);
      child.on('error', () => {
        stopped = true;
      });
      // A helper that ends early closes the pipe; its reply still decides.
      child.stdin.on('error', () => {});
      child.stdout.on('error', stop);
      child.stdout.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > MAX_REPLY_BYTES) stop();
        else chunks.push(chunk);
      });
      child.once('close', (status) => {
        signal.removeEventListener('abort', stop);
        process.removeListener('exit', stop);
        if (stopped || status !== 0) return failed();
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (
            typeof reply?.code !== 'string' ||
            (reply.text !== undefined &&
              (typeof reply.text !== 'string' ||
                Buffer.byteLength(reply.text) > MAX_TEXT_BYTES))
          )
            return failed();
          resolve({ code: reply.code, text: reply.text });
        } catch {
          failed();
        }
      });
      child.stdin.write(`${JSON.stringify(request)}\n`);
      child.stdin.end(audio);
    });
}

export type DictationState =
  | 'ready'
  | 'needs-download'
  | 'downloading'
  | 'unavailable';

const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: {
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });

/** A page's language tag, or null. It reaches the helper as JSON, never a flag. */
function languageOf(value: unknown): string | null {
  return typeof value === 'string' &&
    /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/.test(value)
    ? value
    : null;
}

/** At most `limit` bytes, whatever the request says, and not for ever. */
async function readBody(
  request: Request,
  limit: number,
): Promise<Buffer | 'too-large' | null> {
  if (Number(request.headers.get('content-length') ?? 0) > limit)
    return 'too-large';
  const reader = request.body?.getReader();
  if (!reader) return null;
  const late = setTimeout(
    () => void reader.cancel().catch(() => {}),
    BODY_WAIT_MS,
  );
  const cancelled = () => void reader.cancel().catch(() => {});
  request.signal.addEventListener('abort', cancelled, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks);
      size += value.byteLength;
      if (size > limit) {
        cancelled();
        return 'too-large';
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(late);
    request.signal.removeEventListener('abort', cancelled);
  }
}

/** The samples of exactly the file the page makes: 16 kHz mono 16-bit PCM. */
function samplesOf(wav: Buffer): Buffer | null {
  if (
    wav.length < WAV_HEADER_BYTES ||
    wav.toString('latin1', 0, 4) !== 'RIFF' ||
    wav.toString('latin1', 8, 16) !== 'WAVEfmt ' ||
    wav.readUInt32LE(16) !== 16 ||
    wav.readUInt16LE(20) !== 1 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt32LE(24) !== SAMPLE_RATE ||
    wav.readUInt16LE(34) !== 16 ||
    wav.toString('latin1', 36, 40) !== 'data' ||
    wav.readUInt32LE(40) !== wav.length - WAV_HEADER_BYTES ||
    wav.length % 2
  )
    return null;
  return wav.subarray(WAV_HEADER_BYTES);
}

/**
 * `/api/dictation`, for the owner's own desktop session only:
 *
 *   GET  ?language=en   { state }, never opens a microphone or downloads
 *   POST audio/wav      { text }, empty when nothing was heard
 *   POST { action: 'download', language }   macOS fetches that language's files
 */
export function createDictationRoutes(options: {
  /** `refused`: a token, another site or nobody. `elsewhere`: signed in, but not in the desktop app. */
  access(event: RequestEvent): Promise<'owner' | 'elsewhere' | 'refused'>;
  helper: MacSpeechHelper | null;
  waits?: { status?: number; transcribe?: number; download?: number };
}) {
  const { helper } = options;
  const waits = {
    status: STATUS_WAIT_MS,
    transcribe: TRANSCRIBE_WAIT_MS,
    download: DOWNLOAD_WAIT_MS,
    ...options.waits,
  };
  let writing = false;
  let checking: { language: string; state: Promise<DictationState> } | null =
    null;
  const downloads = new Set<string>();

  /** One helper at a time; pages asking about the same language share it. */
  async function stateOf(language: string): Promise<DictationState> {
    if (!helper) return 'unavailable';
    while (checking && checking.language !== language) await checking.state;
    if (downloads.has(language)) return 'downloading';
    if (checking) return checking.state;
    checking = { language, state: check(helper, language) };
    try {
      return await checking.state;
    } finally {
      checking = null;
    }
  }

  async function check(
    helper: MacSpeechHelper,
    language: string,
  ): Promise<DictationState> {
    try {
      const { code } = await helper(
        { operation: 'speech-status', language },
        { signal: AbortSignal.timeout(waits.status) },
      );
      return code === 'ready' || code === 'downloading'
        ? code
        : code === 'language-not-installed'
          ? 'needs-download'
          : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  async function download(event: RequestEvent) {
    const body = await readBody(event.request, MAX_JSON_BYTES);
    let language: string | null = null;
    try {
      const value = Buffer.isBuffer(body) && JSON.parse(body.toString('utf8'));
      if (value?.action === 'download') language = languageOf(value.language);
    } catch {}
    if (!language) return json({ code: 'invalid_request' }, 400);
    const state = await stateOf(language);
    if (state !== 'needs-download' || !helper) return json({ state });
    // Asked twice at once: the first one is already on its way.
    if (!downloads.has(language)) {
      downloads.add(language);
      const wanted = language;
      // Not awaited: the page asks again until the files are here. A failure
      // shows as `needs-download` once more.
      helper(
        { operation: 'speech-install', language },
        { signal: AbortSignal.timeout(waits.download) },
      )
        .catch(() => {})
        .finally(() => downloads.delete(wanted));
    }
    return json({ state: 'downloading' }, 202);
  }

  async function transcribe(event: RequestEvent) {
    const language = languageOf(event.url.searchParams.get('language'));
    if (!language) return json({ code: 'invalid_request' }, 400);
    if (!helper) return json({ code: 'unavailable' }, 503);
    if (writing) return json({ code: 'busy' }, 429);
    writing = true;
    try {
      const wav = await readBody(event.request, MAX_DICTATION_BYTES);
      if (wav === 'too-large') return json({ code: 'too_long' }, 413);
      const audio = wav && samplesOf(wav);
      if (!audio) return json({ code: 'invalid_audio' }, 400);
      if (!audio.length) return json({ text: '' });
      const { code, text } = await helper(
        { operation: 'speech-transcribe', language },
        {
          audio,
          signal: AbortSignal.any([
            event.request.signal,
            AbortSignal.timeout(waits.transcribe),
          ]),
        },
      );
      if (code === 'completed' && text) return json({ text });
      if (code === 'no-speech') return json({ text: '' });
      if (code === 'language-not-installed' || code === 'unsupported-language')
        return json({ code: 'language_unavailable' }, 409);
      return json({ code: 'failed' }, 502);
    } catch {
      return json({ code: 'failed' }, 502);
    } finally {
      writing = false;
    }
  }

  return {
    // biome-ignore lint/style/useNamingConvention: SvelteKit HTTP method export.
    async GET(event: RequestEvent) {
      const access = await options.access(event);
      if (access === 'refused') return json({ code: 'not_allowed' }, 403);
      const language = languageOf(event.url.searchParams.get('language'));
      if (!language) return json({ code: 'invalid_request' }, 400);
      return json({
        state: access === 'owner' ? await stateOf(language) : 'unavailable',
      });
    },
    // biome-ignore lint/style/useNamingConvention: SvelteKit HTTP method export.
    async POST(event: RequestEvent) {
      if ((await options.access(event)) !== 'owner')
        return json({ code: 'not_allowed' }, 403);
      const type = event.request.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase();
      if (type === 'audio/wav') return transcribe(event);
      if (type === 'application/json') return download(event);
      return json({ code: 'unsupported' }, 415);
    },
  };
}
