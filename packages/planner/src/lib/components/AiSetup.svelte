<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { presentBuiltInPreset } from '../inference/presets.js';

// Executable examples and syntax remain unchanged in every language.
const syntax = { endpoint: 'https://example.com/v1' };

import { translatePlannerStock } from '../i18n/stock.js';

const stock = (text: string) => translatePlannerStock(text, i18n.t);

import { Button, Icon } from '@happyvertical/smrt-ui';
import {
  FieldLabel,
  Input,
  Select,
  Switch,
} from '@happyvertical/smrt-ui/forms';
import { HEAR_ICON, SPEAK_ICON, THINK_ICON } from '../ai/icons.ts';
import { aiState } from '../ai/instance.ts';
import type { CapabilityId } from '../ai/status.ts';
import {
  ASSISTANT_MODELS,
  formatSize,
  getModel,
  graphicsBufferLimit,
  hasRoomFor,
  ROOMY_MODEL_ID,
  shortLabel,
} from '../assistant/models.ts';
import {
  SPEECH_MODELS,
  type SpeechModelId,
  speechModelChoice,
} from '../assistant/voice.svelte.ts';
import { formatPercent } from '../data/format.ts';

interface AiSetupProps {
  /** Which cards to show; all three by default. */
  show?: CapabilityId[];
}

let { show = ['think', 'hear', 'speak'] }: AiSetupProps = $props();

const session = $derived(aiState.session);
const voice = $derived(aiState.voice);
const summaries = $derived(aiState.capabilitiesFor(i18n.t));
const capabilityState = (id: CapabilityId) =>
  summaries.find((s) => s.id === id)?.state ?? 'available';

const mode = $derived(aiState.inference.mode);
const byo = $derived(aiState.byo);
const thinkWhere = $derived(
  summaries.find((s) => s.id === 'think')?.where ?? '',
);
const modeLabel = $derived({
  manual: i18n.t(M['planner.copy.manual_planning_93d366']),
  byo: i18n.t(M['planner.copy.your_model_941e13']),
  browser: i18n.t(M['planner.copy.in_browser_model_webllm_2e33bc']),
  host: i18n.t(M['planner.copy.this_site_s_server_d92c0e']),
} as const);

const model = $derived(getModel(session.prefs.modelId));
// A roomy graphics card can run the smarter model; it is only suggested, the
// visitor's own choice is never changed for them.
let bufferLimit = $state(0);
$effect(() => {
  void graphicsBufferLimit().then((limit) => {
    bufferLimit = limit;
  });
});
const roomy = $derived(getModel(ROOMY_MODEL_ID));
const suggestRoomy = $derived(
  !!roomy &&
    session.prefs.modelId !== ROOMY_MODEL_ID &&
    session.status !== 'loading' &&
    session.status !== 'ready' &&
    hasRoomFor(roomy, bufferLimit),
);
const thinkPercent = $derived(Math.round(session.progress.progress * 100));
const hearPercent = $derived(Math.round(voice.progress * 100));
const thinkPercentText = $derived(
  formatPercent(thinkPercent / 100, i18n.locale),
);
const hearPercentText = $derived(formatPercent(hearPercent / 100, i18n.locale));
const hearMegabytes = $derived(Math.round(voice.size / 1_000_000));
const speechChoice = $derived(speechModelChoice(voice.model));
// Hands-free needs the downloaded model; say so instead of a dead switch.
const handsFreeAvailable = $derived(voice.status === 'ready');
</script>

{#if aiState.notice}
  <p class="smrt-ai-setup__notice"  role="status" data-smrt-component="AiSetup">{aiState.noticeFor(i18n.t)}</p>
{/if}

<div class="smrt-ai-setup__root" data-smrt-component="AiSetup">
  {#if show.includes('think')}
    <section class="smrt-ai-setup__card" data-smrt-part="item" data-state={capabilityState('think')} aria-labelledby="ai-think">
      <header>
        <span class="smrt-ai-setup__badge" data-smrt-part="icon"><Icon path={THINK_ICON} size={22} /></span>
        <div>
          <h2 id="ai-think">{i18n.t(M["planner.copy.think_7ed41c"])}</h2>
          <p class="smrt-ai-setup__sub" data-smrt-part="description">
            {i18n.t(M["planner.copy.the_assistant_s_language_model_97c7d1"])}{thinkWhere ? `: ${thinkWhere}` : ''}
          </p>
        </div>
      </header>
      {#if aiState.availableModes.length > 1}
        <label>
          {i18n.t(M["planner.copy.assistant_mode_adbb9d"])}
          <Select
            value={mode}
            onchange={(event) =>
              aiState.selectInference(event.currentTarget.value as keyof typeof modeLabel)}
          >
            {#each aiState.availableModes as option (option)}
              <option value={option}>{modeLabel[option]}</option>
            {/each}
          </Select>
        </label>
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.changing_modes_happens_only_when_you_choose_it_here_47a713"])}</p>
      {/if}
      {#if mode === 'manual'}
        <p class="smrt-ai-setup__status" data-smrt-part="status">{i18n.t(M["planner.copy.inference_off_c8fec3"])}</p>
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.build_edit_validate_and_export_your_cookbook_without_a__ed28d7"])}
        </p>
      {:else if mode === 'host'}
        <p class="smrt-ai-setup__status" data-smrt-part="status">{i18n.t(M["planner.copy.server_aef7de"])}</p>
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.this_site_s_server_answers_the_assistant_what_you_type__167fad"])}
        </p>
      {:else if mode === 'byo' && byo}
        {@const preset = byo.preset}
        <label>
          {i18n.t(M["planner.copy.model_provider_ea7038"])}
          <Select
            value={byo.presetId}
            onchange={(event) => byo.select(event.currentTarget.value)}
          >
            {#each byo.presets as option (option.id)}
              <option value={option.id}>{presentBuiltInPreset(option, i18n.t).label}</option>
            {/each}
          </Select>
        </label>
        <div class="smrt-ai-setup__field" data-smrt-part="field">
          <FieldLabel for="byo-url" label={i18n.t(M["planner.copy.address_56ef8f"])} />
          <Input
            id="byo-url"
            type="url"
            autocomplete="off"
            spellcheck={false}
            placeholder={syntax.endpoint}
            value={byo.baseUrl}
            readonly={!preset?.customUrl}
            oninput={(event) => byo.setBaseUrl(event.currentTarget.value)}
          />
        </div>
        <div class="smrt-ai-setup__field" data-smrt-part="field">
          <FieldLabel for="byo-model" label={i18n.t(M["planner.copy.model_5e2c61"])} />
          <Input
            id="byo-model"
            type="text"
            autocomplete="off"
            spellcheck={false}
            value={byo.model}
            oninput={(event) => byo.setModel(event.currentTarget.value)}
          />
        </div>
        {#if !preset?.keyless}
          <div class="smrt-ai-setup__field" data-smrt-part="field">
            <FieldLabel for="byo-key" label={i18n.t(M["planner.copy.key_99a52d"])} />
            <Input
              id="byo-key"
              type="password"
              autocomplete="off"
              spellcheck={false}
              placeholder={i18n.t(M["planner.copy.paste_your_key_e3c28a"])}
              value={byo.key}
              oninput={(event) => byo.setKey(event.currentTarget.value)}
            />
          </div>
          {#if byo.keyForOtherAddress}
            <p class="smrt-ai-setup__meta" data-smrt-part="meta">
              {i18n.t(M["planner.copy.a_key_is_saved_for_another_address_so_it_is_not_used_he_3e46dd"])}
            </p>
          {/if}
          <p class="smrt-ai-setup__meta" data-smrt-part="meta">
            {aiState.inference.credentialPersistence === 'memory'
              ? i18n.t(M["planner.copy.kept_only_in_this_tab_until_reload_c19795"])
              : i18n.t(M["planner.copy.stored_only_in_this_browser_ab2b5f"])}{i18n.t(M["planner.copy.and_sent_only_to_e40917"])} {byo.baseUrl || i18n.t(M["planner.copy.the_address_above_1e3bed"])} {i18n.t(M["planner.copy.https_or_this_computer_36ffa6"])}
            <button class="smrt-ai-setup__link" data-smrt-part="action" type="button" onclick={() => byo.forgetKey()}>
              {i18n.t(M["planner.copy.forget_the_key_6a0aa1"])}
            </button>
          </p>
        {/if}
        {#if preset?.cors}
          <p class="smrt-ai-setup__meta" data-smrt-part="meta"><strong>{i18n.t(M["planner.copy.browser_access_ab4b5a"])}</strong> {presentBuiltInPreset(preset, i18n.t).cors}</p>
        {/if}
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.what_you_type_and_a_short_summary_of_your_plan_is_sent__04233b"])}
        </p>
        {#if byo.testStatus === 'ok' || byo.testStatus === 'failed' || byo.testStatus === 'testing'}
          <p
            class={byo.testStatus === 'failed' ? 'smrt-ai-setup__error' : 'smrt-ai-setup__status'} data-smrt-part="status"
            role={byo.testStatus === 'failed' ? 'alert' : 'status'}
          >
            {byo.testStatus === 'testing' ? i18n.t(M["planner.copy.testing_407b7a"]) : byo.testMessageFor(i18n.t)}
          </p>
        {/if}
        {#if byo.active}
          <p class="smrt-ai-setup__status" data-smrt-part="status" role="status">{i18n.t(M["planner.copy.using_afe773"])} {byo.model}.</p>
        {/if}
        <div class="smrt-ai-setup__actions" data-smrt-part="actions">
          <Button
            variant="secondary"
            disabled={byo.testStatus === 'testing'}
            onclick={() => void byo.test()}
          >
            {i18n.t(M["planner.copy.test_connection_5bcf31"])}
          </Button>
          {#if byo.active}
            <Button variant="secondary" onclick={() => byo.stop()}>{i18n.t(M["planner.copy.stop_using_ef22ba"])}</Button>
          {:else}
            <Button disabled={!byo.complete} onclick={() => byo.use()}>{i18n.t(M["planner.copy.use_this_model_1f2ba2"])}</Button>
          {/if}
        </div>
      {:else if session.status === 'unsupported'}
        <p role="status">
          {i18n.t(M["planner.copy.this_browser_has_no_webgpu_which_the_model_needs_try_a__eca18b"])}
        </p>
      {:else}
        <label>
          {i18n.t(M["planner.copy.model_5e2c61"])}
          <Select
            value={session.prefs.modelId}
            disabled={session.status === 'loading'}
            onchange={(event) => session.select(event.currentTarget.value)}
          >
            {#each ASSISTANT_MODELS as option (option.id)}
              <option value={option.id}>{i18n.stock(option.label)}</option>
            {/each}
          </Select>
        </label>
        {#if model}
          <p class="smrt-ai-setup__meta" data-smrt-part="meta">
            {formatSize(model.downloadMB, i18n.locale, i18n.t)} {i18n.t(M["planner.copy.to_download_once_needs_5c981a"])}
            {formatSize(model.vramMB, i18n.locale, i18n.t)} {i18n.t(M["planner.copy.of_graphics_memory_use_wi_fi_on_a_metered_connection_653556"])}
          </p>
        {/if}
        {#if suggestRoomy && roomy}
          <p class="smrt-ai-setup__meta" data-smrt-part="meta">
            {i18n.t(M["planner.copy.your_graphics_card_has_room_for_370164"])} {shortLabel(roomy)}{i18n.t(M["planner.copy.which_understands_more_478e24"])}
            <Button variant="secondary" onclick={() => session.select(ROOMY_MODEL_ID)}>
              {i18n.t(M["planner.copy.use_c36d81"])} {shortLabel(roomy)}
            </Button>
          </p>
        {/if}
        {#if session.status === 'ready'}
          <p class="smrt-ai-setup__status" data-smrt-part="status" role="status">
            {model ? shortLabel(model) : i18n.t(M["planner.copy.the_model_1ba70b"])} {i18n.t(M["planner.copy.is_ready_17f558"])}
          </p>
          <div class="smrt-ai-setup__actions" data-smrt-part="actions">
            <Button variant="secondary" onclick={() => session.unload()}>{i18n.t(M["planner.copy.unload_6b88fe"])}</Button>
          </div>
        {:else if session.status === 'loading'}
          <div role="status" aria-live="polite">
            <progress max="100" value={thinkPercent} aria-label={i18n.t(M["planner.copy.model_download_progress_273d2f"])}
              >{thinkPercentText}</progress
            >
            <p class="smrt-ai-setup__meta" data-smrt-part="meta">{thinkPercentText}. {session.progress.messageKey ? i18n.t(session.progress.messageKey) : session.progress.text}</p>
          </div>
          <div class="smrt-ai-setup__actions" data-smrt-part="actions">
            <Button variant="secondary" onclick={() => session.cancel()}>{i18n.t(M["planner.copy.cancel_19766e"])}</Button>
          </div>
        {:else}
          <p class="smrt-ai-setup__status" data-smrt-part="status">
            {session.consented ? i18n.t(M["planner.copy.downloaded_load_it_to_start_e1a495"]) : i18n.t(M["planner.copy.not_downloaded_efb2b9"])}
          </p>
          {#if session.status === 'error'}
            <p class="smrt-ai-setup__error" data-smrt-part="error" role="alert">
              {i18n.t(M["planner.copy.the_model_could_not_start_27b63d"])} {i18n.message(session.error)}
            </p>
          {/if}
          <div class="smrt-ai-setup__actions" data-smrt-part="actions">
            <Button onclick={() => void session.start()}>
              {session.consented ? i18n.t(M["planner.copy.load_8a6bdb"]) : i18n.t(M["planner.copy.download_d6eafe"])}
            </Button>
          </div>
        {/if}
      {/if}
    </section>
  {/if}

  {#if show.includes('hear')}
    <section class="smrt-ai-setup__card" data-smrt-part="item" data-state={capabilityState('hear')} aria-labelledby="ai-hear">
      <header>
        <span class="smrt-ai-setup__badge" data-smrt-part="icon"><Icon path={HEAR_ICON} size={22} /></span>
        <div>
          <h2 id="ai-hear">{i18n.t(M["planner.copy.hear_35e856"])}</h2>
          <p class="smrt-ai-setup__sub" data-smrt-part="description">{i18n.t(M["planner.copy.voice_typing_speech_to_text_f1469f"])}</p>
        </div>
      </header>
      {#if voice.status === 'checking'}
        <p class="smrt-ai-setup__meta" data-smrt-part="meta" role="status">{i18n.t(M["planner.copy.checking_this_browser_7a9d60"])}</p>
      {:else if voice.status === 'browser'}
        <p class="smrt-ai-setup__status" data-smrt-part="status">{i18n.t(M["planner.copy.built_into_your_browser_6a81c0"])}</p>
      {:else if voice.status === 'downloading'}
        <div role="status" aria-live="polite">
          {#if voice.preparing}
            <p class="smrt-ai-setup__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.getting_ready_03e04a"])}</p>
          {:else}
            <progress max="100" value={hearPercent} aria-label={i18n.t(M["planner.copy.speech_model_download_65e575"])}
              >{hearPercentText}</progress
            >
            <p class="smrt-ai-setup__meta" data-smrt-part="meta">
              {voice.cached ? i18n.t(M["planner.copy.turning_on_fbd70a"]) : i18n.t(M["planner.copy.downloading_37b345"])} {hearPercentText}
            </p>
          {/if}
        </div>
        <div class="smrt-ai-setup__actions" data-smrt-part="actions">
          <Button variant="secondary" onclick={() => voice.cancel()}>{i18n.t(M["planner.copy.cancel_19766e"])}</Button>
        </div>
      {:else if voice.status === 'ready'}
        <p class="smrt-ai-setup__status" data-smrt-part="status">
          {speechChoice.label}{i18n.t(M["planner.copy.running_on_this_device_159ec1"])}
        </p>
      {:else}
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">
          {voice.browserWorks
            ? i18n.t(M["planner.copy.you_chose_the_downloadable_model_6842fc"])
            : i18n.t(M["planner.copy.your_browser_can_t_do_voice_typing_on_its_own_30c2e3"])}
          {formatSize(hearMegabytes, i18n.locale, i18n.t)}{i18n.t(M["planner.copy.downloaded_once_442f76"])}
          {voice.cached ? i18n.t(M["planner.copy.it_is_already_on_this_device_0908e5"]) : ''}
        </p>
        {#if voice.status === 'error'}
          <p class="smrt-ai-setup__error" data-smrt-part="error" role="alert">
            {i18n.t(M["planner.copy.voice_typing_could_not_start_69c183"])} {i18n.message(voice.error)}
          </p>
        {/if}
        <div class="smrt-ai-setup__actions" data-smrt-part="actions">
          <Button onclick={() => void voice.enable()}>
            {voice.cached ? i18n.t(M["planner.copy.turn_on_5a1f09"]) : i18n.t(M["planner.copy.download_d6eafe"])}
          </Button>
        </div>
      {/if}
      {#if voice.status !== 'browser' && voice.status !== 'checking'}
        <label>
          {i18n.t(M["planner.copy.speech_model_b2f052"])}
          <Select
            value={voice.model}
            disabled={voice.status === 'downloading'}
            onchange={(event) =>
              void voice.setModel(event.currentTarget.value as SpeechModelId)}
          >
            {#each SPEECH_MODELS as option (option.id)}
              <option value={option.id}>
                {option.label}, {formatSize(Math.round(option.bytes / 1_000_000), i18n.locale, i18n.t)}
              </option>
            {/each}
          </Select>
        </label>
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">{i18n.stock(speechChoice.note)}.</p>
      {/if}
      {#if voice.browserWorks && voice.status !== 'downloading'}
        <Switch
          checked={voice.preferLocal}
          label={i18n.t(M["planner.copy.use_the_downloadable_model_instead_d84c3c"])}
          onchange={(event) => void voice.setPreferLocal(event.currentTarget.checked)}
        />
      {/if}
      {#if voice.status !== 'checking'}
        <Switch
          checked={aiState.prefs.handsFree}
          disabled={!handsFreeAvailable && !aiState.prefs.handsFree}
          label={i18n.t(M["planner.copy.hands_free_120969"])}
          onchange={(event) => aiState.setHandsFree(event.currentTarget.checked)}
        />
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.start_when_i_talk_stop_when_i_pause_230bb3"])}
          {handsFreeAvailable ? '' : i18n.t(M["planner.copy.needs_the_downloaded_speech_model_cafcd3"])}
        </p>
        <Switch
          checked={aiState.prefs.sendOnPause}
          disabled={!aiState.handsFreeActive}
          label={i18n.t(M["planner.copy.send_when_i_stop_talking_9009ce"])}
          onchange={(event) => aiState.setSendOnPause(event.currentTarget.checked)}
        />
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">
          {i18n.t(M["planner.copy.sends_your_message_after_a_short_pause_needs_hands_free_81f1a3"])}
        </p>
      {/if}
    </section>
  {/if}

  {#if show.includes('speak')}
    <section class="smrt-ai-setup__card" data-smrt-part="item" data-state={capabilityState('speak')} aria-labelledby="ai-speak">
      <header>
        <span class="smrt-ai-setup__badge" data-smrt-part="icon"><Icon path={SPEAK_ICON} size={22} /></span>
        <div>
          <h2 id="ai-speak">{i18n.t(M["planner.copy.speak_cb09d4"])}</h2>
          <p class="smrt-ai-setup__sub" data-smrt-part="description">{i18n.t(M["planner.copy.read_replies_aloud_text_to_speech_e38325"])}</p>
        </div>
      </header>
      {#if aiState.speakSupported}
        <p class="smrt-ai-setup__status" data-smrt-part="status">{i18n.t(M["planner.copy.browser_voices_bf665a"])}</p>
        <Switch
          checked={aiState.prefs.readAloud}
          label={i18n.t(M["planner.copy.read_replies_aloud_462e51"])}
          onchange={(event) => aiState.setReadAloud(event.currentTarget.checked)}
        />
        <p class="smrt-ai-setup__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.a_better_voice_you_can_download_is_coming_3eb295"])}</p>
      {:else}
        <p role="status">{i18n.t(M["planner.copy.this_browser_has_no_speech_synthesis_9a3422"])}</p>
      {/if}
    </section>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-ai-setup__root {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
    gap: var(--smrt-spacing-4);
    min-width: 0;
  }
  .smrt-ai-setup__card {
    display: grid;
    align-content: start;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-4);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-3);
  }
  .smrt-ai-setup__badge {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 2.5rem;
    height: 2.5rem;
  }
  .smrt-ai-setup__card[data-state='off'] .smrt-ai-setup__badge {
    position: relative;
  }
  .smrt-ai-setup__card[data-state='off'] .smrt-ai-setup__badge::after {
    position: absolute;
    width: 70%;
    height: 0;
    transform: rotate(-45deg);
  }
  h2,
  p {
    margin: 0;
  }
  label {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-ai-setup__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  progress {
    width: 100%;
  }
  .smrt-ai-setup__notice {
    margin: 0 0 var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3);
  }
  .smrt-ai-setup__field {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  .smrt-ai-setup__link {
    padding: 0;
    cursor: pointer;
  }
  .smrt-ai-setup__card[data-state='off'] .smrt-ai-setup__badge::after {
    content: '';
  }
}

@layer smrt.theme {
  .smrt-ai-setup__card {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-lg);
    background: var(--smrt-surface-panel, transparent);
  }
  .smrt-ai-setup__badge {
    border-radius: 50%;
    border: var(--smrt-hairline);
  }
  .smrt-ai-setup__card[data-state='ready'] .smrt-ai-setup__badge {
    background: var(--smrt-color-success-container);
    color: var(--smrt-color-on-success-container);
    border-color: transparent;
  }
  .smrt-ai-setup__card[data-state='available'] .smrt-ai-setup__badge {
    border: var(--smrt-hairline-strong);
    border-style: dashed;
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-ai-setup__card[data-state='off'] .smrt-ai-setup__badge {
    border: var(--smrt-hairline);
    border-style: dashed;
    opacity: 0.5;
  }
  .smrt-ai-setup__card[data-state='off'] .smrt-ai-setup__badge::after {
    border-top: 2px solid currentColor;
  }
  .smrt-ai-setup__sub,
  .smrt-ai-setup__meta,
  label {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-ai-setup__status {
    font-weight: 600;
  }
  .smrt-ai-setup__error {
    color: var(--smrt-color-error);
  }
  .smrt-ai-setup__notice {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
  }
  .smrt-ai-setup__link {
    border: 0;
    background: none;
    color: var(--smrt-color-primary);
    text-decoration: underline;
    font: inherit;
  }
}

</style>
