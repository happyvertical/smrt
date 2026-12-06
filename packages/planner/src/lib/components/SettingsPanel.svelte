<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import type { BrowserAssistantTransport } from '../assistant/transport.ts';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import type {
  PlannerProjectPersistence,
  PlannerProps,
} from '../planner/types.ts';
import { workspacePersistence } from '../planner/workspace.svelte.ts';
import type { AppSettings as Settings } from '../settings/app-settings.ts';
import AppSettings from './AppSettings.svelte';
import ProjectControls from './ProjectControls.svelte';

interface Props
  extends Pick<PlannerProps, 'controller' | 'onreset' | 'resetDisabledReason'> {
  nativeAssistant?: BrowserAssistantTransport;
  projectPersistence?: PlannerProjectPersistence | null;
}
let {
  controller,
  nativeAssistant,
  onreset,
  resetDisabledReason,
  projectPersistence = workspacePersistence,
}: Props = $props();

// The editor holds its own copy so typing is never fought by the store;
// changes reach the cookbook after a short pause (and its save follows).
const DELAY_MS = 300;
let draft = $state<Settings>(cookbookStore.settings());
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = cookbookStore.replacementGeneration;

function change(next: Settings) {
  draft = next;
  clearTimeout(timer);
  timer = setTimeout(commit, DELAY_MS);
}

function commit() {
  if (generation !== cookbookStore.replacementGeneration) {
    clearTimeout(timer);
    timer = undefined;
    generation = cookbookStore.replacementGeneration;
    draft = cookbookStore.settings();
    return;
  }
  if (timer === undefined) return;
  clearTimeout(timer);
  timer = undefined;
  cookbookStore.setSettings(draft);
}

// A cookbook, import or reset replaces the cookbook: show what it holds.
$effect(() => {
  const nextGeneration = cookbookStore.replacementGeneration;
  const stored = cookbookStore.settings();
  if (generation !== nextGeneration) {
    clearTimeout(timer);
    timer = undefined;
    generation = nextGeneration;
    draft = stored;
  } else if (timer === undefined) draft = stored;
});
</script>

<div class="smrt-settings-panel__root" data-smrt-component="SettingsPanel">
  <ProjectControls {projectPersistence} {controller} {nativeAssistant} {onreset} {resetDisabledReason} />
  <p class="smrt-settings-panel__meta" data-smrt-part="meta">
    {i18n.t(M["planner.copy.defaults_for_this_app_they_apply_to_new_records_only_ex_533fe8"])}
  </p>
  <AppSettings value={draft} onchange={change} idPrefix="app-settings-tab" />
</div>

<svelte:window onpagehide={commit} />

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-settings-panel__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-settings-panel__meta {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-settings-panel__meta {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
