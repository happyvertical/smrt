import type { SessionStatus } from '../assistant/session.svelte.ts';
import type { VoiceStatus } from '../assistant/voice.svelte.ts';
import { english, type PlannerTranslate } from '../i18n/translate.js';
import type { InferenceMode } from '../inference/config.ts';

/**
 * What the three capabilities look like to the visitor, derived from the
 * session states. Pure, so the sidebar icons, the setup page and the tests
 * share one reading.
 *
 * - ready: set up and working right now
 * - available: can be set up (or switched on) here
 * - off: this browser cannot do it
 */
export type CapabilityId = 'think' | 'hear' | 'speak';
export type CapabilityState = 'ready' | 'available' | 'off';

export interface CapabilitySummary {
  id: CapabilityId;
  /** "Think", "Hear", "Speak". */
  name: string;
  state: CapabilityState;
  /** The accessible name and tooltip: "Think: Qwen3 1.7B ready". */
  label: string;
  /** Where it runs: "In browser", "Server", "Your model: gpt-4o-mini". Think only. */
  where?: string;
}

export interface CapabilityInput {
  think: {
    status: SessionStatus;
    /** The selected model's short name. */
    model: string;
    /** Loading progress, 0 to 1. */
    progress: number;
    /** A model has been downloaded before. */
    downloaded: boolean;
    /** Where the model runs; default `browser`. */
    mode?: InferenceMode;
    /** Remote modes: the model's name, e.g. `gpt-4o-mini`. */
    remote?: string;
  };
  hear: {
    status: VoiceStatus;
    /** The browser has a microphone API at all. */
    mic: boolean;
  };
  speak: {
    /** The browser has speech synthesis. */
    supported: boolean;
    readAloud: boolean;
  };
}

export function deriveCapabilities(
  input: CapabilityInput,
  t: PlannerTranslate = english,
): CapabilitySummary[] {
  return [
    thinkSummary(input.think, t),
    hearSummary(input.hear, t),
    speakSummary(input.speak, t),
  ];
}

function thinkSummary(
  t: CapabilityInput['think'],
  tMessage: PlannerTranslate,
): CapabilitySummary {
  const base = {
    id: 'think',
    name: tMessage('planner.copy.think_7ed41c'),
  } as const;
  if (t.mode === 'manual') {
    return {
      ...base,
      state: 'off',
      label: tMessage('planner.copy.think_inference_off_f10cd2'),
      where: tMessage('planner.copy.off_ca7981'),
    };
  }
  if (t.mode === 'host') {
    return {
      ...base,
      state: t.status === 'ready' ? 'ready' : 'available',
      label: tMessage('planner.copy.think_server_30838c'),
      where: tMessage('planner.copy.server_aef7de'),
    };
  }
  if (t.mode === 'byo') {
    const where = t.remote
      ? tMessage('planner.copy.your_model_value1_abcbfe', { value1: t.remote })
      : '';
    return t.status === 'ready' && t.remote
      ? {
          ...base,
          state: 'ready',
          label: tMessage('planner.copy.think_value1_89b57c', {
            value1: where,
          }),
          where,
        }
      : {
          ...base,
          state: 'available',
          label: tMessage(
            'planner.copy.think_your_own_model_not_connected_c5b5c8',
          ),
          where: tMessage('planner.copy.your_model_941e13'),
        };
  }
  const browser = thinkInBrowser(t, tMessage);
  return { ...browser, where: tMessage('planner.copy.in_browser_0f1293') };
}

function thinkInBrowser(
  t: CapabilityInput['think'],
  tMessage: PlannerTranslate,
): CapabilitySummary {
  const base = {
    id: 'think',
    name: tMessage('planner.copy.think_7ed41c'),
  } as const;
  if (t.status === 'unsupported') {
    return {
      ...base,
      state: 'off',
      label: tMessage(
        'planner.copy.think_unavailable_this_browser_has_no_webgpu_6969b2',
      ),
    };
  }
  if (t.status === 'ready') {
    return {
      ...base,
      state: 'ready',
      label: tMessage('planner.copy.think_value1_ready_176569', {
        value1: t.model,
      }),
    };
  }
  if (t.status === 'loading') {
    return {
      ...base,
      state: 'available',
      label: tMessage('planner.copy.think_value1_loading_value2_5931b0', {
        value1: t.model,
        value2: Math.round(t.progress * 100),
      }),
    };
  }
  return {
    ...base,
    state: 'available',
    label: t.downloaded
      ? tMessage('planner.copy.think_value1_downloaded_not_loaded_0bb5c0', {
          value1: t.model,
        })
      : tMessage('planner.copy.think_not_set_up_1d6c42'),
  };
}

function hearSummary(
  h: CapabilityInput['hear'],
  t: PlannerTranslate,
): CapabilitySummary {
  const base = { id: 'hear', name: t('planner.copy.hear_35e856') } as const;
  if (!h.mic) {
    return {
      ...base,
      state: 'off',
      label: t(
        'planner.copy.hear_unavailable_this_browser_has_no_microphone_access_ad3f9c',
      ),
    };
  }
  if (h.status === 'browser') {
    return {
      ...base,
      state: 'ready',
      label: t(
        'planner.copy.hear_voice_typing_ready_using_your_browser_594b55',
      ),
    };
  }
  if (h.status === 'ready') {
    return {
      ...base,
      state: 'ready',
      label: t(
        'planner.copy.hear_voice_typing_ready_using_the_downloaded_model_c2ec15',
      ),
    };
  }
  if (h.status === 'downloading') {
    return {
      ...base,
      state: 'available',
      label: t('planner.copy.hear_downloading_the_speech_model_cf0d52'),
    };
  }
  return {
    ...base,
    state: 'available',
    label: t('planner.copy.hear_not_set_up_c5e96b'),
  };
}

function speakSummary(
  s: CapabilityInput['speak'],
  t: PlannerTranslate,
): CapabilitySummary {
  const base = { id: 'speak', name: t('planner.copy.speak_cb09d4') } as const;
  if (!s.supported) {
    return {
      ...base,
      state: 'off',
      label: t(
        'planner.copy.speak_unavailable_this_browser_has_no_speech_synthesis_995fb8',
      ),
    };
  }
  if (s.readAloud) {
    return {
      ...base,
      state: 'ready',
      label: t(
        'planner.copy.speak_reading_replies_aloud_with_browser_voices_95b787',
      ),
    };
  }
  return {
    ...base,
    state: 'available',
    label: t('planner.copy.speak_not_switched_on_72b5cf'),
  };
}

/** What the visitor has set up, for the first-visit decision. */
export interface SetupFacts {
  /** They downloaded a language model before. */
  thinkDownloaded: boolean;
  /** They downloaded the speech model before. */
  hearDownloaded: boolean;
  readAloud: boolean;
  /** They chose "I don't need AI". */
  dismissed: boolean;
  /** They already built something (recipes or features). */
  built: boolean;
}

/**
 * Whether the first thing shown is the AI setup form: only for a visitor who
 * has set nothing up, has not said they do not need AI, and has nothing built.
 */
export function needsFirstRunSetup(facts: SetupFacts): boolean {
  if (facts.dismissed || facts.built) return false;
  return !(facts.thinkDownloaded || facts.hearDownloaded || facts.readAloud);
}
