// PDF pages with no embedded text, read on this Mac. The desktop app's signed
// helper (`SMRT_DESKTOP_APPLE_BRIDGE`, started with `ocr`) renders them with
// PDFKit and reads them with Vision. Nothing leaves this computer and no file
// is written: the document goes to the helper's standard input only.

import { spawn } from 'node:child_process';
import { release } from 'node:os';
import { isAbsolute } from 'node:path';
import type { CookbookIntakeOptions } from './intake.js';

/** Recorded on every recognised page, so it never passes as embedded text. */
export const PAGE_TEXT_RECOGNIZER = Object.freeze({
  provider: 'apple-vision',
  model: 'VNRecognizeTextRequest-accurate',
  version: '1',
});

type ExtractionAdapter = NonNullable<CookbookIntakeOptions['adapter']>;

const MAX_REPLY_BYTES = 40 * 1024 * 1024;

/**
 * The text of each page it could read, by page number; a blank page is ''. A
 * page missing from the answer was not read (failure or deadline).
 */
export type PageTextRecognizer = (
  bytes: Uint8Array,
  pages: number[],
  options: { signal?: AbortSignal; timeoutMs: number },
) => Promise<Map<number, RecognizedPage>>;

export interface RecognizedPage {
  text: string;
  /** The page holds more text than one answer carries. */
  cut?: boolean;
}

/** The helper the desktop app passed in, on macOS 13 (Darwin 22) or later. */
export function desktopPageTextRecognizer(
  executable = process.env.SMRT_DESKTOP_APPLE_BRIDGE,
): PageTextRecognizer | null {
  if (
    !executable ||
    !isAbsolute(executable) ||
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    !(Number(release().split('.')[0]) >= 22)
  )
    return null;
  return (bytes, pages, { signal, timeoutMs }) =>
    new Promise((resolve) => {
      const found = new Map<number, RecognizedPage>();
      if (signal?.aborted) return resolve(found);
      const child = spawn(executable, ['ocr'], {
        env: {},
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const chunks: Buffer[] = [];
      let length = 0;
      const stop = () => {
        child.kill('SIGKILL');
      };
      const timer = setTimeout(stop, timeoutMs);
      signal?.addEventListener('abort', stop, { once: true });
      process.once('exit', stop);
      child.on('error', () => {});
      child.stdin.on('error', () => {});
      child.stdout.on('error', stop);
      child.stdout.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > MAX_REPLY_BYTES) stop();
        else chunks.push(chunk);
      });
      // Every whole line counts, however the helper ended.
      child.once('close', () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        process.removeListener('exit', stop);
        const lines = Buffer.concat(chunks).toString('utf8').split('\n');
        for (const line of lines.slice(0, -1)) {
          try {
            const { page, text, cut } = JSON.parse(line);
            if (pages.includes(page) && typeof text === 'string')
              found.set(page, { text, cut: cut === true });
          } catch {
            // Not a page line.
          }
        }
        resolve(found);
      });
      child.stdin.write(`${JSON.stringify({ pages })}\n`);
      child.stdin.end(bytes);
    });
}

/**
 * The adapter, plus recognition of the PDF pages it reported as having no text.
 * Embedded text is extracted as before; a blank page stays "no text". Both
 * steps share the one extraction deadline, which the job lease is sized for.
 */
export function withPageTextRecognition(
  adapter: ExtractionAdapter,
  recognize: PageTextRecognizer,
): ExtractionAdapter {
  return {
    async extract(request) {
      const started = Date.now();
      const result = await adapter.extract(request);
      const pages = result.errors.flatMap(({ category, location }) =>
        category === 'unsupported_type' && location.kind === 'page'
          ? [location.page]
          : [],
      );
      const timeoutMs = request.limits.timeoutMs - (Date.now() - started);
      if (!pages.length || request.signal?.aborted || timeoutMs <= 0)
        return result;
      await request.beforeProviderCall?.();
      const found = await recognize(request.bytes, pages, {
        signal: request.signal,
        timeoutMs,
      });
      for (const page of pages) {
        const { text, cut } = found.get(page) ?? { text: '' };
        // Blank or unread: the page keeps its "no text" error and banner.
        if (!text.trim()) continue;
        const at = result.errors.findIndex(
          ({ location }) => location.kind === 'page' && location.page === page,
        );
        result.errors.splice(
          at,
          1,
          ...(cut
            ? [
                {
                  category: 'limit' as const,
                  location: { kind: 'page' as const, page },
                },
              ]
            : []),
        );
        result.omitted = result.omitted.filter(
          (location) => location.kind !== 'page' || location.page !== page,
        );
        result.segments.push({
          text,
          location: { kind: 'page', page },
          provenance: { ...PAGE_TEXT_RECOGNIZER },
          kind: 'text',
          confidence: null,
          boxes: null,
        });
      }
      const pageOf = ({ location }: (typeof result.segments)[number]) =>
        location.kind === 'page' ? location.page : 0;
      result.segments.sort((a, b) => pageOf(a) - pageOf(b));
      if (result.segments.some((s) => s.provenance.provider === 'apple-vision'))
        result.capabilities.push({
          ...PAGE_TEXT_RECOGNIZER,
          confidence: false,
          boxes: false,
          location: 'page',
          truncation: 'unknown',
          usage: 'unknown',
        });
      result.status = !result.errors.length
        ? 'complete'
        : result.segments.length
          ? 'partial'
          : result.errors.every((e) => e.category === 'unsupported_type')
            ? 'unsupported'
            : 'failed';
      return result;
    },
  };
}
