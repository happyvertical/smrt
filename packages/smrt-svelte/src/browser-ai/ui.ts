/**
 * Browser AI Module UI Slot Declarations
 *
 * This file defines the UI extension points for the browser-ai module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Browser AI module UI slots
 */
export const BROWSER_AI_UI_SLOTS: Record<string, ModuleUISlot> = {
  'ai-loading-overlay': {
    id: 'ai-loading-overlay',
    label: 'AI Loading Overlay',
    labelKey: 'ui.browser_ai.metadata.ai_loading_overlay.label',
    description: 'Loading overlay for AI operations',
    descriptionKey: 'ui.browser_ai.metadata.ai_loading_overlay.description',
    icon: 'loader',
    category: 'display',
    order: 1,
    propsInterface: 'AILoadingOverlayProps',
  },
  'capability-gate': {
    id: 'capability-gate',
    label: 'Capability Gate',
    labelKey: 'ui.browser_ai.metadata.capability_gate.label',
    description: 'Conditionally render content based on AI capabilities',
    descriptionKey: 'ui.browser_ai.metadata.capability_gate.description',
    icon: 'shield',
    category: 'action',
    order: 2,
    propsInterface: 'CapabilityGateProps',
  },
  'download-progress': {
    id: 'download-progress',
    label: 'Download Progress',
    labelKey: 'ui.browser_ai.metadata.download_progress.label',
    description: 'Progress indicator for model downloads',
    descriptionKey: 'ui.browser_ai.metadata.download_progress.description',
    icon: 'download',
    category: 'display',
    order: 3,
    propsInterface: 'DownloadProgressProps',
  },
  'stt-test': {
    id: 'stt-test',
    label: 'STT Test',
    labelKey: 'ui.browser_ai.metadata.stt_test.label',
    description: 'Speech-to-text testing component',
    descriptionKey: 'ui.browser_ai.metadata.stt_test.description',
    icon: 'mic',
    category: 'form',
    order: 4,
    propsInterface: 'STTTestProps',
  },
  'voice-input': {
    id: 'voice-input',
    label: 'Voice Input',
    labelKey: 'ui.browser_ai.metadata.voice_input.label',
    description: 'Voice input component with STT',
    descriptionKey: 'ui.browser_ai.metadata.voice_input.description',
    icon: 'mic',
    category: 'form',
    order: 5,
    propsInterface: 'VoiceInputProps',
  },
};

/**
 * Browser AI module metadata
 */
export const BROWSER_AI_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-svelte/browser-ai',
  displayName: 'Browser AI',
  displayNameKey: 'ui.browser_ai.metadata.module.label',
  description: 'Browser AI capabilities: STT, TTS, LLM with adapter pattern',
  descriptionKey: 'ui.browser_ai.metadata.module.description',
  uiSlots: BROWSER_AI_UI_SLOTS,
  models: [],
  collections: [],
};
