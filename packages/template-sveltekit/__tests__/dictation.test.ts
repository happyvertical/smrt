import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDictationRoutes,
  desktopSpeechHelper,
  MAX_DICTATION_BYTES,
  type MacSpeechHelper,
} from '../host/dictation.js';

const origin = 'http://127.0.0.1:4999';

function wav(samples = Buffer.alloc(3200, 1), change?: (wav: Buffer) => void) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24);
  header.writeUInt32LE(32_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  const file = Buffer.concat([header, samples]);
  change?.(file);
  return file;
}

function event(init: RequestInit & { path?: string } = {}): RequestEvent {
  const url = new URL(init.path ?? '/api/dictation?language=en-US', origin);
  return { url, request: new Request(url, init) } as RequestEvent;
}
const recording = (
  body: BodyInit = new Uint8Array(wav()),
  init: RequestInit & { path?: string } = {},
) =>
  event({
    method: 'POST',
    headers: { 'content-type': 'audio/wav' },
    body,
    ...init,
  });
const downloading = (body: unknown = { action: 'download', language: 'es-ES' }) =>
  event({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

function routes(
  helper: MacSpeechHelper | null,
  options: Partial<Parameters<typeof createDictationRoutes>[0]> = {},
) {
  return createDictationRoutes({
    access: async () => 'owner',
    helper,
    ...options,
  });
}
const answers = (code: string, text?: string) =>
  vi.fn<MacSpeechHelper>(async () => ({ code, text }));
const read = async (response: Response) => ({
  status: response.status,
  body: await response.json(),
});

describe('what this Mac can take dictation in', () => {
  it.each([
    ['ready', 'ready'],
    ['downloading', 'downloading'],
    ['language-not-installed', 'needs-download'],
    ['unsupported-language', 'unavailable'],
    ['unsupported-hardware', 'unavailable'],
    ['runtime-unavailable', 'unavailable'],
    // The answer of a desktop app from before this helper could listen.
    ['invalid-request', 'unavailable'],
  ])('reads the helper’s %s as %s', async (code, state) => {
    const helper = answers(code);
    expect(await read(await routes(helper).GET(event()))).toEqual({
      status: 200,
      body: { state },
    });
    // Looking never transcribes and never downloads.
    expect(helper.mock.calls.map(([request]) => request)).toEqual([
      { operation: 'speech-status', language: 'en-US' },
    ]);
  });

  it('is unavailable without a helper, with a failing one and with a hung one', async () => {
    const hung = vi.fn<MacSpeechHelper>(
      (_, { signal }) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
    );
    for (const helper of [
      null,
      vi.fn<MacSpeechHelper>().mockRejectedValue(new Error('crash')),
      hung,
    ]) {
      const { GET } = routes(helper, { waits: { status: 20 } });
      expect((await read(await GET(event()))).body).toEqual({
        state: 'unavailable',
      });
    }
  });

  it('starts one helper however many pages ask at once', async () => {
    let answer!: () => void;
    let running = 0;
    let most = 0;
    const helper = vi.fn<MacSpeechHelper>(() => {
      most = Math.max(most, ++running);
      return new Promise((resolve) => {
        answer = () => {
          running--;
          resolve({ code: 'ready' });
        };
      });
    });
    const { GET } = routes(helper);
    const all = ['en-US', 'en-US', 'es-ES', 'es-ES'].map((language) =>
      GET(event({ path: `/api/dictation?language=${language}` })),
    );
    await new Promise((resolve) => setTimeout(resolve));
    expect(helper).toHaveBeenCalledOnce();
    answer();
    // The other language waits for its turn, then shares one check as well.
    await vi.waitFor(() => expect(helper).toHaveBeenCalledTimes(2));
    answer();
    for (const response of await Promise.all(all))
      expect(await read(response)).toEqual({
        status: 200,
        body: { state: 'ready' },
      });
    expect(helper).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
    // Not remembered: the files may be gone the next time.
    const later = GET(event());
    await vi.waitFor(() => expect(helper).toHaveBeenCalledTimes(3));
    answer();
    expect((await read(await later)).body).toEqual({ state: 'ready' });
  });

  it('refuses a language it cannot name', async () => {
    const helper = answers('ready');
    for (const language of ['', 'EN', '--help', 'en-US;x', 'e'.repeat(99)])
      expect(
        (
          await routes(helper).GET(
            event({
              path: `/api/dictation?language=${encodeURIComponent(language)}`,
            }),
          )
        ).status,
      ).toBe(400);
    expect(helper).not.toHaveBeenCalled();
  });
});

describe('who may use it', () => {
  it('refuses everybody but the owner in the desktop app, before the body is read', async () => {
    const helper = answers('ready');
    for (const access of ['refused', 'elsewhere'] as const) {
      const { GET, POST } = routes(helper, { access: async () => access });
      const looked = await read(await GET(event()));
      expect(looked).toEqual(
        access === 'refused'
          ? { status: 403, body: { code: 'not_allowed' } }
          : { status: 200, body: { state: 'unavailable' } },
      );
      for (const sent of [recording(), downloading()]) {
        expect((await POST(sent)).status).toBe(403);
        expect(sent.request.bodyUsed).toBe(false);
      }
    }
    expect(helper).not.toHaveBeenCalled();
  });
});

describe('writing a recording down', () => {
  it('hands the samples to the helper and returns its words, uncached', async () => {
    const helper = answers('completed', 'Three jars of jam');
    const samples = Buffer.from([1, 2, 3, 4]);
    const response = await routes(helper).POST(
      recording(new Uint8Array(wav(samples))),
    );
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await read(response)).toEqual({
      status: 200,
      body: { text: 'Three jars of jam' },
    });
    const [request, { audio }] = helper.mock.calls[0];
    expect(request).toEqual({
      operation: 'speech-transcribe',
      language: 'en-US',
    });
    expect(Buffer.from(audio!)).toEqual(samples);
  });

  it.each([
    ['nothing heard', 'no-speech', 200, { text: '' }],
    [
      'files gone',
      'language-not-installed',
      409,
      { code: 'language_unavailable' },
    ],
    [
      'an unknown language',
      'unsupported-language',
      409,
      { code: 'language_unavailable' },
    ],
    ['a failing helper', 'runtime-unavailable', 502, { code: 'failed' }],
  ])('says %s with a fixed code', async (_, code, status, body) => {
    expect(await read(await routes(answers(code)).POST(recording()))).toEqual({
      status,
      body,
    });
  });

  it('never repeats what a crash said, and takes the next recording', async () => {
    const helper = answers('completed', 'Again');
    helper.mockRejectedValueOnce(new Error('private words'));
    const { POST } = routes(helper);
    expect(await read(await POST(recording()))).toEqual({
      status: 502,
      body: { code: 'failed' },
    });
    expect((await read(await POST(recording()))).body).toEqual({
      text: 'Again',
    });
  });

  it('gives up on a hung helper, and takes one recording at a time', async () => {
    const helper = vi.fn<MacSpeechHelper>(
      (_, { signal }) =>
        new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
    );
    const { POST } = routes(helper, { waits: { transcribe: 50 } });
    const first = POST(recording());
    await vi.waitFor(() => expect(helper).toHaveBeenCalled());
    expect((await POST(recording())).status).toBe(429);
    expect((await first).status).toBe(502);
  });

  it('accepts only the file the page makes, up to two minutes of it', async () => {
    const helper = answers('completed', 'x');
    const { POST } = routes(helper);
    const status = async (body: Buffer) =>
      (await POST(recording(new Uint8Array(body)))).status;
    expect(await status(Buffer.from('not audio'))).toBe(400);
    expect(await status(wav(undefined, (f) => f.writeUInt16LE(2, 22)))).toBe(400);
    expect(await status(wav(undefined, (f) => f.writeUInt32LE(44_100, 24)))).toBe(400);
    expect(await status(wav(undefined, (f) => f.writeUInt32LE(99, 40)))).toBe(400);
    expect(await status(Buffer.alloc(MAX_DICTATION_BYTES + 1))).toBe(413);
    // The same without a declared length.
    const endless = new ReadableStream({
      pull: (controller) => controller.enqueue(new Uint8Array(1024 * 1024)),
    });
    expect(
      (
        await POST(
          recording(endless, { duplex: 'half' } as unknown as RequestInit),
        )
      ).status,
    ).toBe(413);
    expect(
      (
        await POST(
          recording(undefined, {
            headers: { 'content-type': 'audio/webm' },
          }),
        )
      ).status,
    ).toBe(415);
    expect(helper).not.toHaveBeenCalled();
    expect(await status(wav(Buffer.alloc(120 * 32_000)))).toBe(200);
  });
});

describe('downloading a language', () => {
  it('starts only when asked, once, and says when the files are here', async () => {
    let installed = false;
    let finish = () => {};
    const helper = vi.fn<MacSpeechHelper>(async ({ operation }) => {
      if (operation === 'speech-install')
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      return { code: installed ? 'ready' : 'language-not-installed' };
    });
    const { GET, POST } = routes(helper);
    const installs = () =>
      helper.mock.calls.filter(([r]) => r.operation === 'speech-install');
    const state = async () =>
      (
        await read(
          await GET(event({ path: '/api/dictation?language=es-ES' })),
        )
      ).body.state;
    expect(await state()).toBe('needs-download');
    expect(installs()).toHaveLength(0);
    const both = await Promise.all([POST(downloading()), POST(downloading())]);
    expect(both.map((r) => r.status).sort()).toContain(202);
    expect(installs()).toHaveLength(1);
    expect(await state()).toBe('downloading');
    installed = true;
    finish();
    await vi.waitFor(async () => expect(await state()).toBe('ready'));
    expect((await read(await POST(downloading()))).body).toEqual({
      state: 'ready',
    });
    expect(installs()).toHaveLength(1);
  });

  it('asks again after a download that failed', async () => {
    const helper = vi.fn<MacSpeechHelper>(async ({ operation }) => {
      if (operation === 'speech-install') throw new Error('offline');
      return { code: 'language-not-installed' };
    });
    const { GET, POST } = routes(helper);
    expect((await POST(downloading())).status).toBe(202);
    await vi.waitFor(async () =>
      expect(
        (
          await read(
            await GET(event({ path: '/api/dictation?language=es-ES' })),
          )
        ).body.state,
      ).toBe('needs-download'),
    );
  });

  it('refuses anything but that one request', async () => {
    const helper = answers('language-not-installed');
    for (const body of [null, {}, { action: 'download' }, { language: 'es' }])
      expect((await routes(helper).POST(downloading(body))).status).toBe(400);
    expect(helper).not.toHaveBeenCalled();
  });
});

// The helper starts only on an Apple silicon Mac with macOS 26.
describe.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')(
  'the desktop helper',
  () => {
    let directory: string | undefined;
    afterEach(async () => {
      if (directory) await rm(directory, { recursive: true });
      directory = undefined;
    });
    async function helper(body: string) {
      directory = await mkdtemp(join(tmpdir(), 'dictation-'));
      const file = join(directory, 'helper');
      await writeFile(file, `#!/bin/sh\n${body}\n`, { mode: 0o700 });
      return desktopSpeechHelper(file)!;
    }
    const request = {
      operation: 'speech-transcribe',
      language: 'en-US',
    } as const;
    const signal = () => AbortSignal.timeout(5_000);

    it('gets the request line, then exactly the samples, and no environment', async () => {
      const run = await helper(
        `[ "$1" = speech ] && [ -z "$HOME" ] || exit 1
read -r line
bytes=$(/usr/bin/wc -c | /usr/bin/tr -d ' ')
case "$line" in '{"operation":"speech-transcribe","language":"en-US"}') printf '{"code":"completed","text":"%s"}' "$bytes";; esac`,
      );
      expect(
        await run(request, { audio: Buffer.alloc(200_000), signal: signal() }),
      ).toEqual({ code: 'completed', text: '200000' });
      // The recording was never a file.
      expect(await readdir(directory!)).toEqual(['helper']);
    });

    it.each([
      ['crashes', 'exit 9'],
      ['says nothing', 'exit 0'],
      ['says too much', 'exec /usr/bin/yes'],
      ['answers something else', `printf '{"text":"hi"}'`],
    ])('fails when it %s', async (_, body) => {
      const run = await helper(body);
      await expect(
        run(request, { audio: Buffer.alloc(200_000), signal: signal() }),
      ).rejects.toThrow('The speech helper failed.');
    });

    it('is ended when the wait is over', async () => {
      const run = await helper('exec /bin/sleep 60');
      const started = Date.now();
      await expect(
        run(request, { signal: AbortSignal.timeout(100) }),
      ).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(5_000);
    });

    it('does not exist without the desktop app', () => {
      expect(desktopSpeechHelper('')).toBeNull();
      expect(desktopSpeechHelper('relative/helper')).toBeNull();
    });
  },
);

/** The rule the on-device AI routes keep, for the microphone's route. */
it('no MCP, plugin or assistant tool file reaches it, and nothing here saves, logs or forwards audio', async () => {
  const root = new URL('../', import.meta.url);
  const code = (text: string) =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const found: string[] = [];
  for (const directory of ['host', 'cookbook-template/src']) {
    const base = new URL(`${directory}/`, root);
    for (const file of await readdir(base, { recursive: true }))
      if (
        /\.(?:ts|svelte)$/.test(file) &&
        /host\.dictation|createDictationRoutes|desktopSpeechHelper|\/api\/dictation/.test(
          code(await readFile(new URL(file, base), 'utf8')),
        )
      )
        found.push(`${directory}/${file}`);
  }
  expect(found.sort()).toEqual([
    'cookbook-template/src/lib/local-dictation.ts',
    'cookbook-template/src/routes/api/dictation/+server.ts',
    'host/dictation.ts',
    'host/server.ts',
  ]);
  const route = code(await readFile(new URL('host/dictation.ts', root), 'utf8'));
  expect(route).not.toMatch(
    /node:fs|node:http|node:net|\bfetch\(|console\.|writeFile|https?:\/\//,
  );
  const swift = code(
    await readFile(
      new URL(
        '../smrt-desktop/wrapper/native/apple-foundation-models.swift',
        root,
      ),
      'utf8',
    ),
  );
  // Apple's server-backed recogniser and the microphone stay out of the helper.
  expect(swift).toContain('SpeechTranscriber');
  expect(swift).not.toMatch(
    /SFSpeech|AVCapture|AVAudioEngine|AVAudioRecorder|URLSession|FileManager/,
  );
});
