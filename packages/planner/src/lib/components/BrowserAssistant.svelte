<script lang="ts">
import {
  createI18nContext,
  setI18nContext,
  useI18n,
} from '@happyvertical/smrt-ui/i18n';
import { captionMessages } from '../i18n/strings.captions.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';
import { presentReportTemplate } from '../reports/intent.ts';

const i18n = usePlannerI18n();
const parentI18n = useI18n();
const questionI18n = createI18nContext(undefined, parentI18n);
questionI18n.t = (key, variables) =>
  presentReportTemplate(i18n.t, key, variables);
setI18nContext(questionI18n);

import { AssistantDock } from '@happyvertical/smrt-chat/svelte';
import {
  type ReportConfirmationOutcome,
  runtimeReportProposalFromMessage,
} from '@happyvertical/smrt-reports/svelte';
import { Button } from '@happyvertical/smrt-ui';
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { untrack } from 'svelte';
import { cancelsSpeech } from '../ai/echo-gate.ts';
import { aiState } from '../ai/instance.ts';
import { getModel, shortLabel } from '../assistant/models.ts';
import { isOfferRef } from '../assistant/offers.svelte.ts';
import { plannerConversationStarters } from '../assistant/starters.ts';
import { isThemeUndoRef } from '../assistant/theme-undo.svelte.ts';
import { createHandsFreeCapture as handsFreeCapture } from '../assistant/voice-host.ts';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import { parseCookbook } from '../cookbook/validate.js';
import { useDataSource } from '../data/context.ts';
import { applyLibraryCookbook, needsConfirm } from '../library/apply.ts';
import { resolveLibraryCookbook } from '../library/document.js';
import { getLibraryCookbook } from '../library/index.ts';
import { previewMenu } from '../library/menu.ts';
import { appHref } from '../planner/app.svelte.ts';
import { recipes as authoredRecipes } from '../recipes/index.ts';
import { recipeState } from '../recipes/state.svelte.ts';
import { plannerReportsFor } from '../reports/planner.ts';
import { plannerReportSources } from '../reports/sources.ts';
import { settingsOfCookbook } from '../settings/app-settings.ts';
import ReportProposalCard from './ReportProposalCard.svelte';
import VoiceTyping from './VoiceTyping.svelte';

interface BrowserAssistantProps {
  /** The registry the shell gives its `dock` snippet. */
  registry: DataSurfaceRegistry;
  /** The AI models page; a mounted `Planner` serves it at `#/ai/`. */
  settingsHref?: string;
  /** The page shown beside the assistant; ordinary dictation ends with it. */
  currentHref?: string;
}

let {
  registry,
  settingsHref = appHref('/ai/'),
  currentHref,
}: BrowserAssistantProps = $props();

// Hands-free is turned on to talk while moving around the app, and the open
// dock shows that it listens, so there the page is left as it was. Turning the
// mode on or off is not a change of page either.
let dictationHref = $state(untrack(() => currentHref));
$effect.pre(() => {
  const next = currentHref;
  if (!untrack(() => aiState.handsFreeActive)) dictationHref = next;
});

// The model and voice live in the shared AI state (the sidebar icons and the
// AI models page read the same), so closing the dock keeps them loaded.
const session = $derived(aiState.session);
const voice = $derived(aiState.voice);
let resetRevision = $state(0);
// AssistantDock owns its rendered thread, composer and pending requests. Reset
// retires that state immediately; ordinary conversation notifications do not.
$effect(() => {
  const transport = session.transport;
  resetRevision = transport.resetRevision;
  return transport.subscribeConversation(() => {
    resetRevision = transport.resetRevision;
  });
});
const model = $derived(getModel(session.prefs.modelId));
const dataSource = useDataSource();
const suggestions = $derived(
  plannerConversationStarters(
    plannerReportSources(recipeState.ids, authoredRecipes),
    i18n.t,
    i18n.hasMessage,
  ),
);
const thinkName = $derived(
  session.mode === 'manual'
    ? i18n.t(M['planner.copy.off_ca7981'])
    : session.mode === 'browser'
      ? model
        ? shortLabel(model)
        : ''
      : session.mode === 'host'
        ? i18n.t(
            aiState.inference.host
              ? M['planner.copy.server_aef7de']
              : M['planner.copy.host_model_f664ed'],
          )
        : session.remoteLabel,
);

// Applying a cookbook runs the Cookbooks tab's path, with the cookbook's own
// settings. It only ever runs from the confirm button below.
$effect(() => {
  const offers = session.offers;
  offers.presentError = (cookbook, error, t) => {
    const parsed = resolveLibraryCookbook(
      cookbook,
      (input) => parseCookbook(input, { translate: t }),
      settingsOfCookbook(cookbook.settings),
    );
    return parsed.ok ? error : parsed.error;
  };
  offers.applier = (cookbook) => {
    const result = applyLibraryCookbook(
      cookbook,
      cookbookStore,
      settingsOfCookbook(cookbook.settings),
    );
    if (!result.ok) return result.error;
    dataSource.reset?.();
    return null;
  };
  return () => {
    offers.applier = null;
    offers.presentError = null;
  };
});

// Reports the assistant builds run over this data source's sample rows.
$effect(() => {
  session.reports = plannerReportsFor(dataSource);
  return () => {
    session.reports = null;
  };
});
</script>

{#snippet localizedMessage({ message }: { message: import('@happyvertical/smrt-chat/svelte').AssistantMessage })}
  <p class="smrt-browser-assistant__message" data-smrt-part="message">{session.transport.presentMessage?.(message, i18n.t, i18n.locale) ?? message.content}</p>
{/snippet}

{#snippet themeUndo(ref: unknown)}
  {#if isThemeUndoRef(ref) && session.themeUndos}
    {@const entry = session.themeUndos.undos[ref.undoId]}
    {#if entry?.status === 'available'}
      <div class="smrt-browser-assistant__offer" data-smrt-part="status" role="group" aria-label={i18n.t(M["planner.copy.theme_change_6439c3"])}>
        <Button variant="secondary" onclick={() => session.themeUndos?.undo(entry.id)}>
          {i18n.t(M["planner.copy.undo_theme_change_fd61d5"])}
        </Button>
      </div>
    {:else if entry?.status === 'undone'}
      <p class="smrt-browser-assistant__offer-note" data-smrt-part="status" role="status">{i18n.t(M["planner.copy.theme_restored_1c580b"])}</p>
    {/if}
  {/if}
{/snippet}

{#snippet toolCard(message: {id?:string; toolCallData?: unknown })}
  {#each Array.isArray(message.toolCallData) ? message.toolCallData : [message.toolCallData] as ref, i (i)}
    {@render offerCard(ref)}
    {@render themeUndo(ref)}
    {@render reportCard(ref,message.id)}
  {/each}
{/snippet}

{#snippet reportCard(ref: unknown,messageId?:string)}
  {@const proposal = runtimeReportProposalFromMessage({ toolCallData: ref })}
  {#if proposal}
    <ReportProposalCard
      {proposal}
      displayDescription={session.transport.presentReportDescription?.(messageId,proposal.specHash,i18n.t,i18n.locale)}
      answered={(ref as { outcome?: ReportConfirmationOutcome }).outcome ?? null}
      onoutcome={(outcome) => session.transport.recordReportOutcome(proposal.specHash, outcome)}
    />
  {/if}
{/snippet}

{#snippet offerCard(data: unknown)}
  {#if isOfferRef(data)}
    {@const offer = session.offers.offers[data.offerId]}
    {@const cookbook = offer ? getLibraryCookbook(offer.cookbookId) : undefined}
    {#if offer && cookbook}
      {#if offer.status === 'pending'}
        {@const menu = previewMenu(cookbook.document, i18n)}
        <div class="smrt-browser-assistant__offer" data-smrt-part="status" role="group" aria-label={i18n.t(M["planner.copy.add_the_name_cookbook_17b671"], { name: cookbook.name })}>
          <div class="smrt-browser-assistant__offer-text" data-smrt-part="description">
            <strong>{i18n.t(captionMessages["planner.captions.cookbook_title"], { name: cookbook.name })}</strong>
            <span>{cookbook.summary}</span>
            {#if menu.length}
              <ul class="smrt-browser-assistant__offer-menu" data-smrt-part="list">
                {#each menu as section (section.id)}
                  <li>
                    <b>{section.label}</b>:
                    {section.entries.map((entry) => entry.label).join(', ')}
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
          <Button onclick={() => session.offers.accept(offer.id)}>
            {i18n.t(captionMessages["planner.captions.add_cookbook"], { name: cookbook.name })}
          </Button>
          <Button variant="secondary" onclick={() => session.offers.decline(offer.id)}>
            {i18n.t(M["planner.copy.no_thanks_497807"])}
          </Button>
          {#if needsConfirm(cookbookStore)}
            <small>{i18n.t(M["planner.copy.replaces_your_recipes_menu_and_sample_records_bf4d02"])}</small>
          {/if}
        </div>
      {:else if offer.status === 'applied'}
        <p class="smrt-browser-assistant__offer-note" data-smrt-part="status" role="status">{cookbook.name} {i18n.t(M["planner.copy.set_up_cff454"])}</p>
      {:else if offer.status === 'failed'}
        <p class="smrt-browser-assistant__offer-note" data-smrt-part="error" role="alert">{session.offers.errorFor(offer.id, i18n.t, i18n.locale)}</p>
      {/if}
    {/if}
  {/if}
{/snippet}

<div class="smrt-browser-assistant__root" data-smrt-component="BrowserAssistant">
  {#if session.status === 'unsupported'}
    <div class="smrt-browser-assistant__panel" data-smrt-part="panel" role="status">
      <h2>{i18n.t(M["planner.copy.assistant_unavailable_5efc56"])}</h2>
      <p>
        {i18n.t(M["planner.copy.the_assistant_runs_a_small_model_on_your_graphics_card__d808b7"])}
      </p>
    </div>
  {:else if session.status === 'ready'}
    <div class="smrt-browser-assistant__top" data-smrt-part="header">
      <div class="smrt-browser-assistant__bar" data-smrt-part="actions">
        <span class="smrt-browser-assistant__model-name" data-smrt-part="title">{thinkName}</span>
        <a
          class="smrt-browser-assistant__model-link" data-smrt-part="icon"
          href={settingsHref}
          aria-label={i18n.t(M["planner.copy.ai_settings_change_model_or_voice_94776c"])}
          title={i18n.t(M["planner.copy.ai_settings_377c48"])}
        >
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
            <path
              d="M4 6h8M15 6h1M4 14h1M8 14h8"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
            <circle cx="13.5" cy="6" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5" />
            <circle cx="6.5" cy="14" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
        </a>
      </div>
      <VoiceTyping {voice} />
    </div>
    <!-- Typing or pressing the microphone interrupts a spoken reply. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="smrt-browser-assistant__dock" data-smrt-part="body"
      oninputcapture={(event) => {
        if (cancelsSpeech(event)) aiState.cancelSpeech();
      }}
      onclickcapture={(event) => {
        if (cancelsSpeech(event)) aiState.cancelSpeech();
      }}
    >
      {#key resetRevision}
      <AssistantDock
        transport={session.transport}
        {registry}
        contextMode="server"
        conversations="single"
        {suggestions}
        composerPlaceholder={i18n.t(M["planner.copy.i_run_a_bakery_3c612b"])}
        toolCall={toolCard}
        renderMessage={localizedMessage}
        dictation={voice.dictation}
        dictationMode={aiState.handsFreeActive ? 'hands-free' : 'push'}
        {handsFreeCapture}
        sendOnPause={aiState.sendOnPauseActive}
        speaking={aiState.speaking}
        currentHref={dictationHref}
      />
      {/key}
    </div>
  {:else}
    <!-- The header control only opens the dock once the assistant is ready;
         this covers a dock left open when the model goes away. -->
    <div class="smrt-browser-assistant__panel" data-smrt-part="panel" role="status">
      <h2>{i18n.t(M["planner.copy.assistant_391e40"])}</h2>
      <p>{i18n.t(M["planner.copy.the_assistant_is_not_set_up_adac8b"])}</p>
      <a href={settingsHref}>{i18n.t(M["planner.copy.set_up_the_assistant_472a04"])}</a>
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-browser-assistant__message { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .smrt-browser-assistant__root {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    height: 100%;
    min-width: 0;
    min-height: 0;
  }
  .smrt-browser-assistant__top {
    min-width: 0;
  }
  .smrt-browser-assistant__dock {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .smrt-browser-assistant__panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-4);
    align-content: start;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .smrt-browser-assistant__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
    min-width: 0;
  }
  .smrt-browser-assistant__model-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .smrt-browser-assistant__model-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
  }
  .smrt-browser-assistant__offer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
    margin-top: var(--smrt-spacing-2);
  }
  .smrt-browser-assistant__offer-text {
    display: grid;
    gap: var(--smrt-spacing-1);
    flex-basis: 100%;
  }
  .smrt-browser-assistant__offer-menu {
    margin: 0;
    padding-inline-start: var(--smrt-spacing-4);
  }
  .smrt-browser-assistant__offer-note {
    margin: var(--smrt-spacing-2) 0 0;
  }
  h2,
  p {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-browser-assistant__bar {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-browser-assistant__model-name {
    font-size: var(--smrt-typography-body-small-size, 0.8125rem);
  }
  .smrt-browser-assistant__model-link {
    border-radius: var(--smrt-radius-full);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-browser-assistant__model-link:hover {
    background: color-mix(in srgb, currentColor calc(var(--smrt-state-hover) * 100%), transparent);
  }
  .smrt-browser-assistant__model-link:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-browser-assistant__offer-text span,
  .smrt-browser-assistant__offer-menu {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-browser-assistant__offer small,
  .smrt-browser-assistant__offer-note {
    color: var(--smrt-color-on-surface-variant);
  }
  p {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
