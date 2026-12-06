import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../../i18n/catalog.js';
import { SmrtAppStateManager } from '../../../../state/app-state.svelte.js';
import { createLocalSpeechModel } from '../../../adapters/stt/local-speech-model.js';
import type { DownloadProgressInfo } from '../../../core/types.js';
import Harness from './r60-localization-harness.svelte';

const dependenciesKey = 'ui.browser_ai.speech_dependencies';
const englishDependencies = messageCatalog.messages.find(
  ({ key, locale }) => key === dependenciesKey && locale === 'en',
)?.template;
const spanishDependencies = messageCatalog.messages.find(
  ({ key, locale }) => key === dependenciesKey && locale === 'es',
)?.template;

function find<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing mounted element: ${selector}`);
  return node;
}

const initButton = () =>
  find<HTMLButtonElement>(
    '[data-smrt-component="STTTest"] button:not([data-smrt-part="trigger"])',
  );
const log = () =>
  find('[data-smrt-component="STTTest"] [data-smrt-part="list"]');
const error = (component: string) =>
  find(
    `[data-smrt-component="${component}"] [data-smrt-part="error"]`,
  ).textContent?.trim();

async function speechFailure(model: ReturnType<typeof createLocalSpeechModel>) {
  let progress: DownloadProgressInfo | undefined;
  const failure = await model
    .load({
      onProgress: (event) => {
        if (event.state === 'error') progress = event;
      },
    })
    .then(
      () => null,
      (error: Error) => error,
    );
  if (!failure || !progress)
    throw new Error('Expected speech model error progress.');
  return { failure, progress };
}

function ownedSpeechFailure() {
  return speechFailure(
    createLocalSpeechModel({
      loadSpeech: async () => {
        throw new Error('provider detail');
      },
    }),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('localizes real stock speech failures in progress, VoiceInput, and STTTest', async () => {
  const { failure, progress } = await ownedSpeechFailure();
  expect(progress.error).toBe(failure.message);
  expect(JSON.parse(JSON.stringify(progress))).toEqual({
    state: 'error',
    bytesLoaded: 0,
    bytesTotal: progress.bytesTotal,
    percent: 0,
    error: failure.message,
  });
  expect(failure).toMatchObject({ messageKey: dependenciesKey });
  const manager = new SmrtAppStateManager();
  manager.state.ai.stt.error = failure;
  vi.spyOn(manager, 'initializeSTT').mockRejectedValue(failure);
  const app = mount(Harness, {
    target: document.body,
    props: { manager, progress, mode: 'speech' },
  });
  try {
    flushSync();
    initButton().click();
    await tick();
    app.setLocale('es');
    await tick();
    expect(error('DownloadProgress')).toBe(spanishDependencies);
    expect(error('VoiceInput')).toContain(spanishDependencies);
    expect(error('STTTest')).toBe(spanishDependencies);
    expect(log().textContent).toContain(spanishDependencies);
    app.setLocale('en');
    await tick();
    for (const component of ['DownloadProgress', 'VoiceInput', 'STTTest']) {
      expect(error(component)).toContain(englishDependencies);
    }
    expect(manager.state.ai.stt.error).toBe(failure);
    expect(failure.message).toContain('Failed to initialize local-speech');
  } finally {
    await unmount(app);
  }
});

it('keeps unowned same-text and key-shaped diagnostics verbatim', async () => {
  const owned = await ownedSpeechFailure();
  const external = Object.assign(new Error(owned.failure.message), {
    messageKey: dependenciesKey,
  });
  const manager = new SmrtAppStateManager();
  manager.state.ai.stt.error = external;
  vi.spyOn(manager, 'initializeSTT').mockRejectedValue(
    new Error(dependenciesKey),
  );
  const engineError = Object.assign(new Error('host.diagnostic'), {
    messageKey: dependenciesKey,
  });
  const { failure, progress } = await speechFailure(
    createLocalSpeechModel({
      loadSpeech: async () => ({
        LocalTranscriber: class {
          async preload() {
            throw engineError;
          }
          async dispose() {}
        },
      }),
    }),
  );
  expect(failure).toBe(engineError);
  expect(progress.error).toBe(engineError.message);
  const app = mount(Harness, {
    target: document.body,
    props: { manager, progress, mode: 'speech' },
  });
  try {
    flushSync();
    initButton().click();
    await tick();
    app.setLocale('es');
    await tick();
    expect(error('DownloadProgress')).toBe('host.diagnostic');
    expect(error('VoiceInput')).toContain(external.message);
    expect(error('STTTest')).toBe(dependenciesKey);
    expect(log().textContent).toContain(dependenciesKey);
  } finally {
    await unmount(app);
  }
});

it('reformats existing speech history and leaves transcript source text literal', async () => {
  vi.useFakeTimers();
  const time = new Date(2026, 11, 4, 13, 37, 1);
  vi.setSystemTime(time);
  const transcript = 'ui.browser_ai.speech_dependencies {result}';
  const manager = new SmrtAppStateManager();
  vi.spyOn(manager, 'initializeSTT').mockResolvedValue({} as never);
  vi.spyOn(manager, 'startListening').mockResolvedValue(undefined);
  vi.spyOn(manager, 'stopListening').mockImplementation(async () => {
    manager.state.ai.stt.lastResult = transcript;
  });
  const app = mount(Harness, {
    target: document.body,
    props: { manager, mode: 'speech' },
  });
  try {
    flushSync();
    const hold = find(
      '[data-smrt-component="STTTest"] [data-smrt-part="trigger"]',
    );
    hold.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    hold.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    await tick();
    const resultRow = log().lastElementChild;
    expect(resultRow?.textContent).toContain(
      `[${time.toLocaleTimeString('en')}] Result: "${transcript}"`,
    );
    app.setLocale('es');
    await tick();
    expect(resultRow?.textContent).toContain(
      `[${time.toLocaleTimeString('es')}] Resultado: «${transcript}»`,
    );
    expect(
      find('[data-smrt-component="STTTest"] .smrt-stt-test__transcript')
        .textContent,
    ).toBe(transcript);
    app.setLocale('en');
    await tick();
    expect(resultRow?.textContent).toContain(
      `[${time.toLocaleTimeString('en')}] Result: "${transcript}"`,
    );
  } finally {
    await unmount(app);
  }
});

it('localizes an explicitly shown aggregate failure without changing state or callback', async () => {
  const callback = vi.fn();
  const manager = new SmrtAppStateManager({ onAILoadingChange: callback });
  vi.spyOn(manager, 'initializeTTS').mockRejectedValue(
    new Error('adapter fault'),
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  manager.setAIConfig({
    preload: 'on-visible',
    tts: { type: 'browser-synthesis' },
  });
  const app = mount(Harness, {
    target: document.body,
    props: { manager, mode: 'overlay' },
  });
  try {
    manager.triggerPreload();
    await tick();
    await vi.waitFor(() => expect(manager.aiLoading.phase).toBe('error'));
    const original = manager.aiLoading.error;
    const explicit = find('[data-test-overlay="explicit"]');
    const automatic = find('[data-test-overlay="automatic"]');
    expect(explicit.textContent).toContain('All AI adapters failed to load');
    app.setLocale('es');
    await tick();
    expect(explicit.textContent).toContain(
      'No se pudo cargar ningún adaptador de IA',
    );
    expect(automatic.querySelector('[role="dialog"]')).toBeNull();
    app.setLocale('en');
    await tick();
    expect(explicit.textContent).toContain('All AI adapters failed to load');
    expect(original?.message).toBe('All AI adapters failed to load');
    expect(manager.aiLoading.error).toBe(original);
    expect(callback.mock.lastCall?.[0].error).toBe(original);
    manager.state.aiLoading.error = new Error(original?.message);
    app.setLocale('es');
    await tick();
    expect(explicit.textContent).toContain('All AI adapters failed to load');
  } finally {
    await unmount(app);
  }
});
