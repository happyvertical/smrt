<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

/**
 * AI Loading Overlay Component
 *
 * Shows a full-screen overlay while AI models are being downloaded/initialized.
 * Wraps the generic LoadingOverlay with AI-specific state management.
 */

import { LoadingOverlay } from '@happyvertical/smrt-ui/feedback';
import type { AILoadingState } from '../../../state/app-state.js';
import { getAppStateContext } from '../../../state/context.js';
import { renderBrowserAIMessage } from '../error-presentation.js';

export interface Props {
  /** Custom loading message (overrides auto-detected phase label) */
  message?: string;
  /** Whether to show the overlay (auto-detected from state if not provided) */
  show?: boolean;
  /** Allow dismissing the overlay */
  dismissible?: boolean;
  /** Custom CSS class */
  class?: string;
  /** Callback when dismissed */
  ondismiss?: () => void;
}

const {
  message,
  show,
  dismissible = false,
  class: className = '',
  ondismiss,
}: Props = $props();

const appState = getAppStateContext();

// AI-specific state
const isLoading = $derived(appState.isAILoading);
const aiLoading = $derived(appState.aiLoading);

// Use explicit show prop if provided, otherwise auto-detect from AI state
const shouldShow = $derived(show ?? isLoading);

// Get phase label based on AI loading state
function getPhaseLabel(phase: AILoadingState['phase']): string {
  switch (phase) {
    case 'checking':
      return t(L['ui.localized.a_i_loading_overlay.checking_ai_capabilities']);
    case 'downloading':
      return t(L['ui.localized.a_i_loading_overlay.downloading_ai_models']);
    case 'initializing':
      return t(L['ui.localized.a_i_loading_overlay.initializing_ai']);
    case 'ready':
      return t(L['ui.localized.a_i_loading_overlay.ai_ready']);
    case 'error':
      return t(L['ui.localized.a_i_loading_overlay.error_loading_ai']);
    default:
      return t(L['ui.localized.a_i_loading_overlay.loading']);
  }
}

// Compute props for generic LoadingOverlay
const overlayMessage = $derived(message ?? getPhaseLabel(aiLoading.phase));
const overlayProgress = $derived(aiLoading.overallProgress);
const overlayItems = $derived(aiLoading.loaded);
const overlayError = $derived.by(() => {
  const error = aiLoading.error;
  return error
    ? { message: renderBrowserAIMessage(packageI18n, error, error.message) }
    : null;
});
</script>

<LoadingOverlay
	show={shouldShow}
	message={overlayMessage}
	progress={overlayProgress}
	items={overlayItems}
	error={overlayError}
	dismissible={dismissible}
	class={className}
	ondismiss={ondismiss}
/>
