import { getModel, shortLabel } from '../assistant/models.ts';
import {
  AssistantSession,
  type SessionOptions,
} from '../assistant/session.svelte.ts';
import type { ChatModel } from '../assistant/transport.ts';
import {
  loadVoiceConsent,
  type VoiceOptions,
  VoiceSession,
} from '../assistant/voice.svelte.ts';
import {
  english,
  type PlannerMessageReference,
  type PlannerTranslate,
} from '../i18n/translate.js';
import { ByoModel } from '../inference/byo.svelte.ts';
import {
  type ConfigResult,
  DEFAULT_INFERENCE,
  type InferenceConfig,
  type InferenceMode,
} from '../inference/config.ts';
import { createHostChat } from '../inference/host.ts';
import { createSliceController } from '../planner/commands/index.ts';
import {
  type CapabilitySummary,
  deriveCapabilities,
  needsFirstRunSetup,
} from './status.ts';

/** UI choices that are not part of the cookbook. */
export interface AiPrefs {
  /** "I don't need AI": the first visit never shows the setup form again. */
  dismissed: boolean;
  /** Speak the assistant's replies with the browser's voices. */
  readAloud: boolean;
  /**
   * Hands-free voice typing: start when the visitor talks, stop when they
   * pause, one tap to end. Needs the downloaded speech model.
   */
  handsFree: boolean;
  /**
   * With hands-free on: send the message once the visitor stops talking, so
   * no tap is needed. Ignored while hands-free is off.
   */
  sendOnPause: boolean;
}

export const AI_PREFS_KEY = 'smrt-planner:ai:v1';

export function loadAiPrefs(storage: Storage | null): AiPrefs {
  const prefs: AiPrefs = {
    dismissed: false,
    readAloud: false,
    handsFree: false,
    sendOnPause: false,
  };
  try {
    const raw = storage?.getItem(AI_PREFS_KEY);
    if (!raw) return prefs;
    const value = JSON.parse(raw) as Partial<AiPrefs>;
    prefs.dismissed = value.dismissed === true;
    prefs.readAloud = value.readAloud === true;
    prefs.handsFree = value.handsFree === true;
    prefs.sendOnPause = value.sendOnPause === true;
  } catch {
    // Unreadable or unavailable: the defaults.
  }
  return prefs;
}

export function saveAiPrefs(storage: Storage | null, prefs: AiPrefs): void {
  try {
    storage?.setItem(AI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Not saved; the choice still holds for this visit.
  }
}

/** The slice of `speechSynthesis` the reader uses. */
export interface Synth {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
}

interface SpeechPresentation {
  readonly locale: string;
  t: PlannerTranslate;
}

export interface AiStateOptions {
  storage: Storage | null;
  session: Omit<SessionOptions, 'storage' | 'onReplyPresentation'>;
  voice: Omit<VoiceOptions, 'storage'>;
  /** Defaults to the browser's `speechSynthesis`. */
  synth?: Synth | null;
  mic?: boolean;
  /** For host and bring-your-own requests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/**
 * The one store behind the sidebar icons, the AI models page, the first-visit
 * form and the assistant: it owns the language-model session, the voice-typing
 * session and the read-aloud choice, and reads them as three capabilities.
 */
export class AiState {
  readonly session: AssistantSession;
  readonly voice: VoiceSession;
  prefs = $state<AiPrefs>({
    dismissed: false,
    readAloud: false,
    handsFree: false,
    sendOnPause: false,
  });
  /** True once the browser has read its saved state (nothing before). */
  hydrated = $state(false);
  /** The first-visit setup form is showing. */
  firstRun = $state(false);
  /**
   * A reply is being read aloud, from the moment it is queued until the last
   * utterance ends, errors or is cancelled. Hands-free listening pauses
   * while this is true, so the microphone does not transcribe the voice.
   */
  speaking = $state(false);
  /** Where the model runs, from `planner.config.json` or the `inference` prop. */
  inference = $state<InferenceConfig>(DEFAULT_INFERENCE);
  /** Modes this policy exposes. Manual is always available for a multi-mode policy. */
  availableModes = $state<InferenceMode[]>(['browser']);
  /** Set when the config was unusable and inference fails closed to manual. */
  notice = $state('');
  noticeCause = $state<PlannerMessageReference | undefined>(undefined);
  /** The visitor's own endpoint (byo mode only). */
  byo = $state<ByoModel | null>(null);

  /** Utterances queued and not yet ended; `speaking` is `pending > 0`. */
  private pending = 0;
  /** Bumped on cancel so late events from cancelled utterances are ignored. */
  private generation = 0;

  private readonly options: AiStateOptions;
  /** The config is still being fetched: leave the first-run decision to `configure`. */
  private pendingConfig = false;
  private builtAtHydrate = false;
  private readonly speechPresentations = new Set<SpeechPresentation>();
  private readonly synth: Synth | null;
  private readonly mic: boolean;

  constructor(options: AiStateOptions) {
    this.options = options;
    this.session = new AssistantSession({
      ...options.session,
      storage: options.storage,
      onReplyPresentation: (text, present) => {
        if (!this.prefs.readAloud || !this.synth) return;
        const presentation = [...this.speechPresentations].at(-1);
        this.speak(
          presentation ? present(presentation.t, presentation.locale) : text,
        );
      },
    });
    this.voice = new VoiceSession({
      ...options.voice,
      storage: options.storage,
    });
    this.synth =
      options.synth !== undefined
        ? options.synth
        : typeof speechSynthesis !== 'undefined'
          ? speechSynthesis
          : null;
    this.mic =
      options.mic ??
      (typeof navigator !== 'undefined' && !!navigator.mediaDevices);
  }

  /**
   * Read the saved choices, probe the browser's speech, and decide whether
   * this is a first visit. Call once, in the browser, after the cookbook.
   */
  hydrate(built: boolean): void {
    if (this.hydrated) return;
    this.prefs = loadAiPrefs(this.options.storage);
    this.hydrated = true;
    this.builtAtHydrate = built;
    if (!this.pendingConfig) this.decideFirstRun();
    void this.voice.init();
  }

  /** The layout is fetching `planner.config.json`; `configure` follows. */
  awaitConfig(): void {
    this.pendingConfig = true;
  }

  /**
   * Apply the inference config. `host` is ready at once (nothing to download);
   * `byo` is ready once the visitor has connected an endpoint on the AI page;
   * `browser` is today's WebLLM. An unusable config arrives as `manual` with a
   * `notice`.
   */
  configure(result: ConfigResult): void {
    const { config, notice } = result;
    this.pendingConfig = false;
    this.inference = config;
    this.notice = notice ?? '';
    this.noticeCause = result.noticeCause;
    const configured = [config.mode, ...(config.alternatives ?? [])];
    this.availableModes = [
      ...configured,
      ...(config.alternatives?.length && !configured.includes('manual')
        ? (['manual'] as const)
        : []),
    ];
    this.byo = configured.includes('byo')
      ? new ByoModel({
          storage: this.options.storage,
          credentialPersistence: config.credentialPersistence,
          presets: config.byo?.presets,
          fetch: this.options.fetch,
          onChange: () => this.syncByo(),
        })
      : null;
    this.applyMode(config.mode);
    if (this.hydrated) this.decideFirstRun();
  }

  /**
   * A host's own model (a mounted `Planner`'s `inference.chat`): the host
   * chose and loaded it, so nothing is downloaded and no mode is offered. A
   * function is read on every turn, so a model that loads later still answers.
   */
  useChat(chat: ChatModel | (() => ChatModel | null), label: string): void {
    this.pendingConfig = false;
    this.inference = { mode: 'host' };
    this.notice = '';
    this.noticeCause = undefined;
    this.availableModes = ['host'];
    this.byo = null;
    this.session.setMode('host');
    const read = () => (typeof chat === 'function' ? chat() : chat);
    this.session.useRemote(
      {
        message: (text, options) => {
          const model = read();
          if (!model) {
            throw new Error('The host has not connected a model yet.');
          }
          return model.message(text, options);
        },
      },
      label,
    );
    if (this.hydrated) this.decideFirstRun();
  }

  /**
   * The assistant can answer now: a loaded browser model, the host's server,
   * or a connected endpoint of the visitor's own. Until then the header icon
   * leads to the AI models page instead of an empty chat.
   */
  get assistantReady(): boolean {
    return this.hydrated && this.session.status === 'ready';
  }

  /** Change providers only after a visitor selects one from the configured policy. */
  selectInference(mode: InferenceMode): void {
    if (!this.availableModes.includes(mode) || mode === this.inference.mode) {
      return;
    }
    this.inference = { ...this.inference, mode };
    this.notice = '';
    this.applyMode(mode);
  }

  private applyMode(mode: InferenceMode): void {
    this.session.setMode(mode);
    if (mode === 'host' && this.inference.host) {
      const { controller, store, settings, theme } = this.options.session;
      const plan =
        controller ?? createSliceController({ store, settings, theme });
      this.session.useRemote(
        createHostChat({
          endpoint: this.inference.host.endpoint,
          snapshot: () => plan.snapshot(),
          fetch: this.options.fetch,
        }),
        'Server',
      );
    } else if (mode === 'byo') {
      this.syncByo();
    } else if (mode === 'manual') {
      this.session.useRemote(null, '');
    }
  }

  private syncByo(): void {
    const byo = this.byo;
    if (!byo) return;
    this.session.useRemote(byo.active ? byo.chat() : null, byo.model);
  }

  private decideFirstRun(): void {
    // A host's server needs nothing set up, so the form has nothing to ask for.
    this.firstRun =
      this.inference.mode !== 'host' &&
      this.inference.mode !== 'manual' &&
      needsFirstRunSetup({
        thinkDownloaded:
          this.session.prefs.consented.length > 0 ||
          this.session.status === 'ready',
        hearDownloaded: loadVoiceConsent(this.options.storage),
        readAloud: this.prefs.readAloud,
        dismissed: this.prefs.dismissed,
        built: this.builtAtHydrate,
      });
  }

  /** Before hydration every capability reads as not set up, as on the server. */
  get capabilities(): CapabilitySummary[] {
    return this.capabilitiesFor();
  }

  capabilitiesFor(t: PlannerTranslate = english): CapabilitySummary[] {
    const model = getModel(this.session.prefs.modelId);
    const ready = this.hydrated;
    return deriveCapabilities(
      {
        think: {
          status: ready ? this.session.status : 'idle',
          model: model ? shortLabel(model) : 'model',
          progress: this.session.progress.progress,
          downloaded: ready && this.session.prefs.consented.length > 0,
          mode: this.session.mode,
          remote: this.session.remoteLabel,
        },
        hear: {
          status: ready ? this.voice.status : 'checking',
          mic: !ready || this.mic,
        },
        speak: {
          supported: !ready || this.synth !== null,
          readAloud: ready && this.prefs.readAloud,
        },
      },
      t,
    );
  }

  /** One sentence on where what the visitor types goes, for the AI page. */
  noticeFor(t: PlannerTranslate): string {
    return this.noticeCause
      ? t(
          'planner.copy.the_assistant_settings_could_not_be_used_why_so_inferen_029a11',
          { why: t(this.noticeCause.key, this.noticeCause.vars) },
        )
      : this.notice;
  }

  get privacyNote(): string {
    return this.privacyNoteFor();
  }

  privacyNoteFor(t: PlannerTranslate = english): string {
    if (this.inference.mode === 'manual') {
      return t(
        'planner.copy.inference_is_off_planning_validation_and_export_still_w_10322b',
      );
    }
    if (this.inference.mode === 'host') {
      return t(
        'planner.copy.your_messages_and_a_short_summary_of_your_plan_go_to_th_33a8c1',
      );
    }
    if (this.inference.mode === 'byo') {
      return t(
        'planner.copy.your_messages_and_a_short_summary_of_your_plan_go_to_th_0e4949',
      );
    }
    return t(
      'planner.copy.everything_runs_on_this_device_nothing_you_type_or_say__0326a0',
    );
  }

  get speakSupported(): boolean {
    return this.synth !== null;
  }

  /** "Continue": leave the first-visit form for now. */
  continueFirstRun(): void {
    this.firstRun = false;
  }

  /** "I don't need AI": remembered, so the form never leads again. */
  dismissFirstRun(): void {
    this.firstRun = false;
    this.setPrefs({ ...this.prefs, dismissed: true });
  }

  setReadAloud(on: boolean): void {
    if (on && !this.synth) return;
    if (!on) this.cancelSpeech();
    this.setPrefs({ ...this.prefs, readAloud: on });
  }

  /** "Start when I talk, stop when I pause": remembered across visits. */
  setHandsFree(on: boolean): void {
    this.setPrefs({ ...this.prefs, handsFree: on });
  }

  /** "Send when I stop talking": remembered across visits. */
  setSendOnPause(on: boolean): void {
    this.setPrefs({ ...this.prefs, sendOnPause: on });
  }

  /** Hands-free is active and the visitor asked for a send on each pause. */
  get sendOnPauseActive(): boolean {
    return this.handsFreeActive && this.prefs.sendOnPause;
  }

  /**
   * Hands-free dictation is on and possible: the downloaded model is what
   * writes the sentences down (the browser's own recogniser cannot).
   */
  get handsFreeActive(): boolean {
    return this.prefs.handsFree && this.voice.status === 'ready';
  }

  /** Use the current presentation context while its native assistant is mounted. */
  bindSpeechPresentation(presentation: SpeechPresentation): () => void {
    this.speechPresentations.add(presentation);
    return () => {
      this.speechPresentations.delete(presentation);
    };
  }

  /**
   * Speak a reply when the visitor switched read-aloud on. Paragraphs are
   * separate utterances; `speaking` stays true until the last one ends.
   */
  speak(text: string): void {
    if (!this.prefs.readAloud || !this.synth || !text.trim()) return;
    this.cancelSpeech();
    const chunks = text
      .split(/\n{2,}/)
      .map((chunk) => chunk.trim())
      .filter(Boolean);
    const generation = this.generation;
    this.pending = chunks.length;
    this.speaking = true;
    const settle = () => {
      if (generation !== this.generation) return;
      this.pending = Math.max(0, this.pending - 1);
      if (this.pending === 0) this.speaking = false;
    };
    for (const chunk of chunks) {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.onend = settle;
      utterance.onerror = settle;
      this.synth.speak(utterance);
    }
  }

  /**
   * Stop talking now (typing, the microphone, read-aloud switched off).
   * Clears `speaking` at once rather than waiting for the browser's events.
   */
  cancelSpeech(): void {
    this.generation += 1;
    this.pending = 0;
    this.speaking = false;
    this.synth?.cancel();
  }

  private setPrefs(prefs: AiPrefs): void {
    this.prefs = prefs;
    saveAiPrefs(this.options.storage, prefs);
  }
}
