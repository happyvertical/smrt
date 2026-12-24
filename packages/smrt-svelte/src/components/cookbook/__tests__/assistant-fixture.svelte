<script lang="ts">
import type { AssistantTransport } from '@happyvertical/smrt-chat/svelte';
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';

let {
  transport,
  registry,
  visible,
  currentHref = undefined,
  contextMode,
  toolPresentation,
  dictation = undefined,
  transcribe = undefined,
  dictationSetup = undefined,
  speakReplies = false,
  introduction = undefined,
}: {
  transport: AssistantTransport;
  registry: DataSurfaceRegistry;
  visible?: boolean;
  currentHref?: string;
  contextMode?: string;
  messageFormat?: string;
  toolPresentation?: 'generic';
  dictation?: unknown;
  transcribe?: unknown;
  dictationSetup?: { state?: string } | null;
  speakReplies?: boolean;
  introduction?: { textOnly?: boolean };
} = $props();
</script>
<p data-testid="assistant-dock" data-visible={visible} data-href={currentHref} data-context={contextMode} data-tool-presentation={toolPresentation} data-dictation={typeof dictation === 'function' ? 'source' : 'none'} data-transcribe={typeof transcribe} data-dictation-setup={dictationSetup?.state} data-speak-replies={speakReplies} data-text-only={!!introduction?.textOnly} data-registry={!!registry} data-transport={!!transport}>Docked conversation</p>
