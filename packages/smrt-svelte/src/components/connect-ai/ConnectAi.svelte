<!--
  ConnectAi: connect an AI engine (a coding-agent CLI, ChatGPT or an API key)
  and show whether the app can use it. Onboarding and Settings share it; the
  `variant` prop picks the wording and which engines are shown first.
-->
<script lang="ts">
import { L } from '../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount, untrack } from 'svelte';
import { M } from '../../i18n/strings.connect-ai.js';
import { safeHref } from '../overview/markdown.js';
import ChatGptLogo from './ChatGptLogo.svelte';
import ChoiceCard from './ChoiceCard.svelte';
import {
  apiRow,
  chatgptAction,
  chatgptDescription,
  engineReady,
  toolAction,
  visibleTools,
} from './client.js';
import LocalServerMark from './LocalServerMark.svelte';
import ManagedLocalModel from './ManagedLocalModel.svelte';
import type {
  ConnectAiClient,
  ConnectAiLocalServer,
  ConnectAiState,
} from './types.js';

interface Props {
  /** Authenticated transport, usually createConnectAiClient. No provider clients in the browser. */
  client: ConnectAiClient;
  /** Host's existing inference settings/key form, shared with advanced settings. */
  apiKeyHref: string;
  /** Onboarding and settings share exactly the same engine policy. */
  variant?: 'onboarding' | 'settings';
  /** Optional server-loaded snapshot, refreshed on mount and browser focus. */
  initialState?: ConnectAiState;
  /** Reports readiness so an onboarding host can enable its next step. */
  onchange?: (state: ConnectAiState, ready: boolean) => void;
  /** Sign-in polling interval; defaults to 2.5 seconds. */
  pollMs?: number;
  /** Compact saved-product wording/grouping; defaults stay unchanged. */
  presentation?: 'compact';
  /** Optional disclosure of the host's installed CLI connections in the simple first-run view. */
  additionalProvidersLabel?: string;
  /**
   * When set, "Use an API key" calls this instead of following `apiKeyHref`
   * (the host shows its own key form in place; the link stays the fallback).
   */
  onUseApiKey?: () => void;
  /** Parent step heading. Reuses its name instead of rendering a second heading. */
  headingId?: string;
  /**
   * Level of the first heading this component renders (groups, or the title in
   * the full list); cards sit one level below and the open model panel two.
   * Defaults to 2; pass the host's heading level plus one to nest correctly.
   */
  headingLevel?: 1 | 2 | 3 | 4;
}

let {
  client,
  apiKeyHref,
  variant = 'onboarding',
  initialState,
  onchange,
  pollMs = 2500,
  presentation,
  additionalProvidersLabel,
  headingId,
  headingLevel = 2,
  onUseApiKey,
}: Props = $props();
const level = $derived(headingLevel);
const cardLevel = $derived((headingLevel + 1) as 2 | 3 | 4 | 5);
let info = $state<ConnectAiState | undefined>(untrack(() => initialState));
let busy = $state(false);
let failed = $state(false);
let actionFailed = $state(false);
let cancelUnavailable = $state(false);
let signInUrl = $state<string | undefined>();
let recoveredPending = false;
let message = $state<string | (() => string)>('');
const visibleMessage = $derived(
  typeof message === 'function' ? message() : message,
);
let chatgptState = $state<{
  model: string | null;
  models?: { id: string; label: string }[];
}>();
let localInfo = $state<{
  servers: ConnectAiLocalServer[];
  active: string | null;
}>();
const awaiting = new Set<string>();
let awaitingChatGPT = false;
const ready = $derived(info ? engineReady(info) : false);
// The plain onboarding choice: ChatGPT, a local model, or an API key. Only a
// host that can list local servers (the desktop shell) gets it; a hosted app,
// Settings and the cookbook host keep the full list.
const simple = $derived(
  presentation === 'compact' &&
    variant === 'onboarding' &&
    !!client.localServers &&
    !info?.hosted,
);
const compactInfo = $derived(
  info
    ? {
        ...info,
        tools: info.tools.map((tool) => ({
          ...tool,
          label:
            tool.label ?? (tool.tool === 'codex' ? 'Codex' : 'Claude Code'),
        })),
      }
    : undefined,
);
const shown = $derived(
  compactInfo ? visibleTools(compactInfo, variant) : { main: [], advanced: [] },
);
const mainTools = $derived(shown.main);
const advancedTools = $derived(shown.advanced);
let stopped = false;
let refreshing: Promise<void> | undefined;
const active = new AbortController();
const titleId = $props.id();
const ALL_OPTIONS = [
  { tool: 'claude-code' as const, key: M['ui.connect_ai.claude'] },
  { tool: 'chatgpt' as const, key: M['ui.connect_ai.chatgpt'] },
  { tool: 'codex' as const, key: M['ui.connect_ai.codex'] },
];
// Hosted: the server has no CLI to find and no browser to sign in with.
const tools = $derived(
  info?.hosted
    ? []
    : info?.cliAvailable === false
      ? ALL_OPTIONS.filter(({ tool }) => tool === 'chatgpt')
      : ALL_OPTIONS,
);
const unsupportedCli = $derived(
  info?.cliAvailable === false
    ? ALL_OPTIONS.find(
        ({ tool }) => tool !== 'chatgpt' && tool === info?.engine,
      )
    : undefined,
);

async function refresh(): Promise<void> {
  if (stopped) return;
  if (refreshing) return refreshing;
  const pending = (async () => {
    try {
      const next = await client.state(active.signal);
      if (stopped) return;
      info = next;
      if (next.chatgpt.signingIn && !recoveredPending) await startChatGPT();
      if (!next.chatgpt.signingIn) recoveredPending = false;
      if (presentation !== 'compact' && !actionFailed) failed = false;
      if (!next.chatgpt.signingIn && !awaitingChatGPT) signInUrl = undefined;
      onchange?.(next, engineReady(next));
      // Detected local servers: the plain onboarding step and Settings list them.
      if (
        client.localServers &&
        !next.hosted &&
        (simple || variant === 'settings')
      )
        localInfo = await client
          .localServers(active.signal)
          .catch(() => localInfo);
      if (presentation === 'compact') {
        if (!busy) {
          for (const tool of next.tools) {
            if (!awaiting.has(tool.tool) || tool.login === 'running') continue;
            awaiting.delete(tool.tool);
            if (
              tool.signedIn &&
              tool.ready === true &&
              next.engine !== tool.tool
            ) {
              await client.connect(tool.tool, active.signal);
              info = await client.state(active.signal);
              onchange?.(info, engineReady(info));
            } else if (!tool.signedIn) {
              message = () =>
                t(L['ui.connect_ai.tool_sign_in_failed'], {
                  label:
                    tool.label ??
                    (tool.tool === 'codex' ? 'Codex' : 'Claude Code'),
                });
              failed = true;
            }
          }
          if (awaitingChatGPT && !next.chatgpt.signingIn) {
            awaitingChatGPT = false;
            signInUrl = undefined;
            if (next.chatgpt.signedIn) {
              // Done: the "finish signing in" note no longer applies.
              message = '';
              failed = false;
              await client.choose('chatgpt', active.signal);
              info = await client.state(active.signal);
              onchange?.(info, engineReady(info));
            } else {
              const rawError = next.chatgpt.error?.message;
              message =
                rawError ??
                (() =>
                  t(
                    L[
                      'ui.localized.connect_ai.sign_in_with_chatgpt_did_not_finish_try_again'
                    ],
                  ));
              failed = true;
            }
          }
        }
        chatgptState =
          variant === 'settings' && info?.chatgpt.signedIn
            ? await client.modelState?.(active.signal).catch(() => undefined)
            : undefined;
      }
    } catch (error) {
      if (!stopped) {
        failed = true;
        if (presentation === 'compact')
          message =
            client.errorMessage?.(error) ??
            (() => t(L['ui.localized.connect_ai.could_not_check']));
      }
    }
  })();
  refreshing = pending;
  try {
    await pending;
  } finally {
    if (refreshing === pending) refreshing = undefined;
  }
}

async function act(action: () => Promise<unknown>) {
  if (busy || stopped) return;
  busy = true;
  failed = false;
  actionFailed = false;
  cancelUnavailable = false;
  try {
    await refreshing;
    await action();
    await refresh();
  } catch (error) {
    if (!stopped) {
      failed = true;
      actionFailed = true;
      cancelUnavailable =
        (error as { code?: unknown })?.code === 'chatgpt_cancel_unavailable';
      if (presentation === 'compact')
        message = cancelUnavailable
          ? () => t(M['ui.connect_ai.cancel_unavailable'])
          : (client.errorMessage?.(error) ??
            (() => t(L['ui.localized.connect_ai.something_went_wrong'])));
    }
  } finally {
    if (!stopped) {
      busy = false;
      if (presentation === 'compact' && (awaiting.size || awaitingChatGPT))
        void refresh();
    }
  }
}

async function startChatGPT() {
  recoveredPending = true;
  const result = await client.startChatGPT(active.signal);
  // The server checks inference's canonical authorization URL policy. Keep a
  // browser-side protocol/host guard too; no SDK/server import in this entry.
  if (result.authorizationUrl) {
    const url = new URL(result.authorizationUrl);
    if (
      url.origin !== 'https://auth.openai.com' ||
      url.username ||
      url.password ||
      url.hash
    )
      throw new Error(t(L['ui.localized.connect_ai.invalid_sign_in_url']));
    signInUrl = result.authorizationUrl;
  }
  if (presentation === 'compact') awaitingChatGPT = true;
}

async function use(tool: ConnectAiState['tools'][number]) {
  const label = tool.label ?? (tool.tool === 'codex' ? 'Codex' : 'Claude Code');
  message = () => t(L['ui.connect_ai.checking'], { label });
  await act(async () => {
    const result = client.connectOutcome
      ? await client.connectOutcome(tool.tool, active.signal)
      : await client.connect(tool.tool, active.signal);
    if (result?.result === 'missing') {
      message = () => t(L['ui.connect_ai.not_installed'], { label });
      failed = true;
    } else if (
      result?.result === 'ready' ||
      (tool.signedIn && tool.ready === true)
    )
      message = () => t(L['ui.connect_ai.connected'], { label });
    else {
      awaiting.add(tool.tool);
      message = () => t(L['ui.connect_ai.finish'], { label });
    }
  });
}
const useChatGPT = () =>
  act(async () => {
    await client.choose('chatgpt', active.signal);
    message = () => t(L['ui.localized.connect_ai.using_chatgpt']);
  });
const signInChatGPT = () =>
  act(async () => {
    message = () =>
      t(L['ui.localized.connect_ai.opening_chatgpt_in_your_browser']);
    await startChatGPT();
    message = () =>
      signInUrl
        ? t(
            L[
              'ui.localized.connect_ai.open_the_chatgpt_sign_in_page_below_this_page_updates_when_you_are_done'
            ],
          )
        : t(
            L[
              'ui.localized.connect_ai.finish_signing_in_with_chatgpt_in_your_browser_this_page_updates_when_you_are_done'
            ],
          );
  });
const signOutOfChatGPT = () =>
  act(async () => {
    await client.signOutChatGPT(active.signal);
    awaitingChatGPT = false;
    message = () => t(L['ui.localized.connect_ai.signed_out_of_chatgpt']);
  });
const useLocal = (server: ConnectAiLocalServer) =>
  act(async () => {
    await client.useLocalServer?.(server.id, active.signal);
    message = () =>
      t(M['ui.connect_ai.simple_using'], { server: server.label });
  });
const useApi = () => {
  // Capture the displayed choice before act() waits for an in-flight refresh.
  const local = info?.apiLocalProvider === 'ollama';
  const revision = info?.apiLocalRevision;
  return act(async () => {
    if (local) {
      if (!revision) throw new Error('Missing local engine revision');
      await client.choose('api', active.signal, revision);
    } else {
      await client.choose('api', active.signal);
    }
    message = () =>
      local
        ? t(M['ui.connect_ai.simple_using'], { server: 'Ollama' })
        : t(L['ui.localized.connect_ai.using_your_api_key']);
  });
};
async function pickModel(event: Event) {
  const value = (event.currentTarget as HTMLSelectElement).value;
  await act(async () => {
    await client.chooseModel?.(value || null, active.signal);
    message = () => t(L['ui.localized.connect_ai.model_saved']);
  });
}

onMount(() => {
  stopped = false;
  void refresh();
  const focus = () => {
    if (!busy) void refresh();
  };
  window.addEventListener('focus', focus);
  const timer = setInterval(
    () => {
      if (
        !busy &&
        (info?.tools.some((tool) => tool.login === 'running') ||
          info?.chatgpt.signingIn)
      )
        void refresh();
    },
    Math.max(250, pollMs),
  );
  return () => {
    stopped = true;
    active.abort();
    clearInterval(timer);
    window.removeEventListener('focus', focus);
  };
});
</script>

{#if unsupportedCli}
  <p data-smrt-component="ConnectAi" role="status">{t(M['ui.connect_ai.cli_unavailable'], { tool: t(unsupportedCli.key) })}</p>
{/if}

{#if presentation === 'compact'}
<div class="smrt-connect-ai__connect" data-smrt-component="ConnectAi" data-variant={variant}>
  {#if !compactInfo}
    <p class="smrt-app-shell__muted" role="status">{t(M['ui.connect_ai.compact_loading'])}</p>
  {:else if simple}
    {@const gpt = chatgptAction(compactInfo, t)}
    {@const keyRow = apiRow(compactInfo)}
    <div class="smrt-connect-ai__simple">
      <section class="smrt-connect-ai__section" aria-labelledby="{titleId}-account">
        <svelte:element this={`h${level}`} class="smrt-connect-ai__group" id="{titleId}-account">{t(M['ui.connect_ai.simple_account'])}</svelte:element>
        <ul class="smrt-connect-ai__choices">
          <ChoiceCard headingLevel={cardLevel} title={t(M['ui.connect_ai.chatgpt'])} titleId="{titleId}-chatgpt" connected={gpt.kind === 'in-use'} wide description={chatgptNote} actions={chatgptActions} panel={compactInfo.chatgpt.signingIn || signInUrl ? pendingSignIn : undefined} />
        </ul>
      </section>

      {@render localGroup()}

      <section class="smrt-connect-ai__section" aria-labelledby="{titleId}-key">
        <svelte:element this={`h${level}`} class="smrt-connect-ai__group" id="{titleId}-key">{t(M['ui.connect_ai.group_key'])}</svelte:element>
        <ul class="smrt-connect-ai__choices">
          <ChoiceCard headingLevel={cardLevel} title={t(M['ui.connect_ai.api'])} titleId="{titleId}-api" wide connected={keyRow === 'in-use' && !compactInfo.apiLocalProvider}>
            {#snippet description()}<p>{t(M['ui.connect_ai.key_card_note'])}</p>{/snippet}
            {#snippet actions()}
              {#if additionalProvidersLabel && keyRow === 'available' && !compactInfo.apiLocalProvider}
                <Button variant="secondary" disabled={busy} onclick={useApi}>{t(M['ui.connect_ai.use_key'])}</Button>
              {/if}
              <Button
                variant="secondary"
                href={safeHref(apiKeyHref) ?? undefined}
                onclick={onUseApiKey
                  ? (event) => {
                      event.preventDefault();
                      onUseApiKey();
                    }
                  : undefined}
              >{t(M['ui.connect_ai.simple_use_key'])}</Button>
            {/snippet}
          </ChoiceCard>
        </ul>
      </section>

      {#if additionalProvidersLabel && compactInfo.tools.some((tool) => tool.installed || tool.tool === compactInfo.engine)}
        <section class="smrt-connect-ai__section smrt-connect-ai__other">
          <details open={compactInfo.tools.some((tool) => tool.tool === compactInfo.engine)}>
            <summary class="smrt-connect-ai__group">{additionalProvidersLabel}</summary>
            <ul class="smrt-connect-ai__tools" aria-label={additionalProvidersLabel}>
              {#each compactInfo.tools.filter((tool) => tool.installed || tool.tool === compactInfo.engine) as tool (tool.tool)}
                {@render toolRow(tool, compactInfo)}
              {/each}
            </ul>
          </details>
        </section>
      {/if}
    </div>
  {:else}
    {@const gpt = chatgptAction(compactInfo, t)}
    <ul class="smrt-app-shell__list smrt-connect-ai__tools" aria-label={t(M['ui.connect_ai.options'])}>
      {#each mainTools as tool (tool.tool)}
        {@render toolRow(tool, compactInfo)}
      {/each}
      {#if !compactInfo.hosted}
      <li class="smrt-connect-ai__tool" id="chatgpt">
        <div class="smrt-connect-ai__what">
          <strong>{t(M['ui.connect_ai.chatgpt'])}</strong>
          <span class="smrt-app-shell__muted">{t(M['ui.connect_ai.chatgpt_recommended'])}</span>
          <span class="smrt-app-shell__muted">{chatgptDescription(compactInfo, t)}</span>
          {#if variant === 'settings' && compactInfo.chatgpt?.signedIn && chatgptState?.models?.length}
            <label class="smrt-connect-ai__model">
              <span class="smrt-app-shell__muted">{t(M['ui.connect_ai.model'])}</span>
              <Select class="smrt-app-shell__input" disabled={busy} value={chatgptState.model ?? ''} onchange={pickModel}>
                <option value="">{t(M['ui.connect_ai.recommended_model'])}</option>
                {#each chatgptState.models as m (m.id)}
                  <option value={m.id}>{m.label}</option>
                {/each}
              </Select>
            </label>
          {/if}
        </div>
        <div class="smrt-connect-ai__row-actions">
          {#if gpt.kind === 'in-use'}
            <span class="smrt-app-shell__badge smrt-app-shell__badge-ok">{gpt.label}</span>
          {:else}
            <Button
              type="button"
              class="smrt-app-shell__btn {gpt.kind === 'use' || gpt.kind === 'sign-in' ? 'smrt-app-shell__btn-primary' : ''}"
              disabled={busy || gpt.kind === 'waiting'}
              onclick={() => (gpt.kind === 'use' ? useChatGPT() : signInChatGPT())}
            >{gpt.label}</Button>
          {/if}
          {#if compactInfo.chatgpt.signingIn || signInUrl}{@render pendingSignIn()}{/if}
          {#if compactInfo.chatgpt?.signedIn}
            <Button type="button" class="smrt-app-shell__btn" disabled={busy} onclick={signOutOfChatGPT}>{t(M['ui.connect_ai.compact_sign_out'])}</Button>
          {/if}
        </div>
      </li>
      {/if}
      {#each advancedTools as tool (tool.tool)}
        {@render toolRow(tool, compactInfo)}
      {/each}
    </ul>

    {@render localGroup()}

    {@const api = apiRow(compactInfo)}
    {#if api === 'in-use'}
      <p class="smrt-connect-ai__api">
        <span class="smrt-app-shell__badge smrt-app-shell__badge-ok">{t(M['ui.connect_ai.simple_connected'])}</span> {t(M[compactInfo.apiLocalProvider === 'ollama' ? 'ui.connect_ai.ollama_saved' : 'ui.connect_ai.compact_api_saved'])}
      </p>
    {:else if api === 'available'}
      <p class="smrt-connect-ai__api">
        {t(M[compactInfo.apiLocalProvider === 'ollama' ? 'ui.connect_ai.ollama_saved' : 'ui.connect_ai.compact_api_available'])}
        <Button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-small" disabled={busy} onclick={useApi}>{t(M[compactInfo.apiLocalProvider === 'ollama' ? 'ui.connect_ai.use_ollama' : 'ui.connect_ai.use_key'])}</Button>
      </p>
    {:else if !ready}
      <p class="smrt-connect-ai__api smrt-app-shell__muted">{t(M['ui.connect_ai.not_ready'])}</p>
    {/if}

    {#if !compactInfo.hosted}
    <p class="smrt-app-shell__muted smrt-connect-ai__legal">
      {t(M['ui.connect_ai.compact_legal_before'])}
      <a class="smrt-app-shell__link" href="https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations" target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.compact_preview'])}<span class="smrt-app-shell__sr-only"> {t(M['ui.connect_ai.new_tab'])}</span></a>{t(M['ui.connect_ai.compact_legal_after'])}
    </p>
    {/if}

    <p class="smrt-connect-ai__advanced">
      <a class="smrt-app-shell__link" href={safeHref(apiKeyHref) ?? undefined}>{t(M['ui.connect_ai.compact_advanced'])}</a>
    </p>
  {/if}

  <p class="smrt-app-shell__alert {failed ? 'smrt-app-shell__alert-error' : visibleMessage ? 'smrt-app-shell__alert-ok' : ''} smrt-connect-ai__note" role={failed ? 'alert' : 'status'} hidden={!visibleMessage && !failed}>{visibleMessage || (failed ? t(M['ui.connect_ai.error']) : '')}</p>
  <p class="smrt-app-shell__sr-only" role="status">{ready ? t(M['ui.connect_ai.ready']) : ''}</p>
</div>

{:else}
<section class="smrt-connect-ai__root" data-smrt-component="ConnectAi" data-variant={variant} aria-labelledby={headingId ?? titleId} aria-busy={busy}>
  {#if !headingId}<svelte:element this={`h${level}`} id={titleId} class="smrt-connect-ai__title">{t(M['ui.connect_ai.title'])}</svelte:element>{/if}
  {#if !info}
    <p role="status">{t(M['ui.connect_ai.loading'])}</p>
  {:else}
    {@const data = info}
    <ul class="smrt-connect-ai__choices smrt-connect-ai__full" aria-label={t(M['ui.connect_ai.options'])}>
      {#each tools as option (option.tool)}
        {#if option.tool === 'chatgpt'}
      <ChoiceCard id="chatgpt" headingLevel={cardLevel} wide title={t(M['ui.connect_ai.chatgpt'])} titleId="{titleId}-chatgpt" connected={data.chatgpt.signedIn && data.engine === 'chatgpt'}>
        {#snippet description()}
          <p>{t(M['ui.connect_ai.chatgpt_recommended'])}</p>
          <p>{t(data.chatgpt.signedIn ? M['ui.connect_ai.chatgpt_signed_in'] : data.chatgpt.signingIn ? M['ui.connect_ai.waiting'] : M['ui.connect_ai.chatgpt_description'])}</p>
          {#if data.chatgpt.error}<p role="alert">{t(M['ui.connect_ai.sign_in_error'])}</p>{/if}
        {/snippet}
        {#snippet actions()}
          {#if !(data.chatgpt.signedIn && data.engine === 'chatgpt')}
            <Button disabled={busy || data.chatgpt.signingIn} onclick={() => act(() => data.chatgpt.signedIn ? client.choose('chatgpt', active.signal) : startChatGPT())}>
              {t(data.chatgpt.signingIn ? M['ui.connect_ai.waiting'] : data.chatgpt.signedIn ? M['ui.connect_ai.use'] : M['ui.connect_ai.sign_in'], { tool: t(M['ui.connect_ai.chatgpt']) })}
            </Button>
          {/if}
          {#if data.chatgpt.signingIn || signInUrl}{@render pendingSignIn()}{/if}
          {#if data.chatgpt.signedIn}
            <Button variant="secondary" disabled={busy} onclick={() => act(() => client.signOutChatGPT(active.signal))}>{t(M['ui.connect_ai.sign_out'])}</Button>
          {/if}
        {/snippet}
      </ChoiceCard>
        {:else}
        {@const found = data.tools.find((tool) => tool.tool === option.tool)}
        {@const label = t(option.key)}
      <ChoiceCard headingLevel={cardLevel} wide title={label} titleId="{titleId}-{option.tool}" connected={!!found?.installed && found.signedIn === true && found.ready === true && data.engine === option.tool}>
        {#snippet description()}
          {#if option.tool === 'codex'}<p>{t(M['ui.connect_ai.codex_description'])}</p>{/if}
          <p>{t(!found?.installed ? M['ui.connect_ai.missing'] : found.signedIn === null ? M['ui.connect_ai.unknown'] : found.signedIn && found.ready !== true ? M['ui.connect_ai.unusable'] : found.signedIn ? M['ui.connect_ai.signed_in'] : M['ui.connect_ai.signed_out'])}</p>
          {#if found?.startError}<p role="alert">{t(M[`ui.connect_ai.${found.startError}`])}</p>{/if}
          {#if found?.login === 'failed'}<p role="alert">{t(M['ui.connect_ai.sign_in_error'])}</p>{/if}
        {/snippet}
        {#snippet actions()}
          {#if !found?.installed}
            <Button href={safeHref(found?.installUrl ?? '') ?? undefined} target="_blank" rel="noopener noreferrer" variant="secondary">{t(M['ui.connect_ai.install'], { tool: label })} {t(M['ui.connect_ai.new_tab'])}</Button>
          {:else if !(found.signedIn && found.ready === true && data.engine === option.tool)}
            <Button disabled={busy || found.login === 'running'} onclick={() => act(() => found.signedIn === null || (found.signedIn && found.ready !== true) ? refresh() : client.connect(option.tool, active.signal))}>
              {t(found.login === 'running' ? M['ui.connect_ai.waiting'] : found.signedIn === null || (found.signedIn && found.ready !== true) ? M['ui.connect_ai.retry'] : found.signedIn ? M['ui.connect_ai.use'] : M['ui.connect_ai.sign_in'], { tool: label })}
            </Button>
          {/if}
        {/snippet}
      </ChoiceCard>
        {/if}
      {/each}
    </ul>
    {@render localGroup()}
    <ul class="smrt-connect-ai__choices smrt-connect-ai__full" aria-label={t(M['ui.connect_ai.group_key'])}>
      <ChoiceCard headingLevel={cardLevel} wide title={data.apiLocalProvider === 'ollama' ? 'Ollama' : t(M['ui.connect_ai.api'])} titleId="{titleId}-api" connected={data.apiReady && data.engine === 'api'}>
        {#snippet description()}<p>{t(data.apiLocalProvider === 'ollama' ? M['ui.connect_ai.ollama_saved'] : data.apiReady ? M['ui.connect_ai.api_saved'] : M['ui.connect_ai.api_missing'])}</p>{/snippet}
        {#snippet actions()}
          {#if data.apiReady && data.engine === 'api'}
            <!-- in use: the card's Connected badge says so -->
          {:else if data.apiReady}
            <Button disabled={busy} onclick={useApi}>{t(M[data.apiLocalProvider === 'ollama' ? 'ui.connect_ai.use_ollama' : 'ui.connect_ai.use_key'])}</Button>
          {:else}
            <Button href={safeHref(apiKeyHref) ?? undefined} variant="secondary">{t(M['ui.connect_ai.save_key'])}</Button>
          {/if}
        {/snippet}
      </ChoiceCard>
    </ul>
    <p role="status">{t(engineReady(info) ? M['ui.connect_ai.ready'] : M['ui.connect_ai.not_ready'])}</p>
    {#if !info.hosted}
    <p>{t(M['ui.connect_ai.legal'])}</p>
    <p><a href="https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations" target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.preview'])} {t(M['ui.connect_ai.new_tab'])}</a></p>
    {/if}
  {/if}
  {#if failed}
    <p role="alert">{t(cancelUnavailable ? M['ui.connect_ai.cancel_unavailable'] : M['ui.connect_ai.error'])}</p>
    <Button variant="secondary" disabled={busy} onclick={() => { recoveredPending = false; actionFailed = false; failed = false; void refresh(); }}>{t(M['ui.connect_ai.retry'])}</Button>
  {/if}
</section>

{/if}


{#snippet localGroup()}
  {@const servers = (localInfo?.servers ?? []).filter((server) => server.available)}
  {@const showManaged = !!client.managedLocalModel && !!info && !info.hosted}
  {#if info && !info.hosted && (showManaged || servers.length > 0)}
    <section class="smrt-connect-ai__section {simple ? '' : 'smrt-connect-ai__managed'}" aria-labelledby="{titleId}-local">
      <svelte:element this={`h${level}`} class="smrt-connect-ai__group" id="{titleId}-local">{t(M['ui.connect_ai.simple_local'])}</svelte:element>
      <!-- The download card comes first and is never collapsed. Ollama and Lemonade show their own marks (nominative use); others a generic icon. -->
      <ul class="smrt-connect-ai__choices">
        {#if showManaged && client.managedLocalModel}
          <ManagedLocalModel client={client.managedLocalModel} onUsed={refresh} {pollMs} headingLevel={cardLevel as 2 | 3 | 4 | 5} />
        {/if}
        {#each servers as server, index (server.id)}
          {@const inUse = info.engine === 'api' && localInfo?.active === server.id}
          <!-- A lone last card takes the whole row instead of leaving half of it empty. -->
          <ChoiceCard headingLevel={cardLevel} wide={index === servers.length - 1 && servers.length % 2 === 1} title={server.label} titleId="{titleId}-server-{server.id}" connected={inUse}>
            {#snippet mark()}<LocalServerMark id={server.id} />{/snippet}
            {#snippet description()}<p>{t(M['ui.connect_ai.local_server_note'], { address: server.address })}</p>{/snippet}
            {#snippet actions()}
              {#if !inUse}
                <Button type="button" variant="secondary" class="smrt-app-shell__btn" disabled={busy} aria-describedby="{titleId}-server-{server.id}" onclick={() => useLocal(server)}>{t(M['ui.connect_ai.compact_use'], { tool: server.label })}</Button>
              {/if}
            {/snippet}
          </ChoiceCard>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

{#snippet chatgptNote()}
  <p>{t(M['ui.connect_ai.chatgpt_card_note'])}</p>
{/snippet}

{#snippet chatgptActions()}
  {@const gpt = chatgptAction(compactInfo!, t)}
  {#if gpt.kind === 'in-use'}
    <Button type="button" variant="secondary" class="smrt-app-shell__btn" disabled={busy} onclick={signOutOfChatGPT}>{t(M['ui.connect_ai.simple_change'])}</Button>
  {:else}
    <!-- OpenAI's approved Continue with ChatGPT button (black variant, white logo). -->
    <!-- raw-primitive-allow: OpenAI's approved sign-in button markup (data-oai-siwc-button, black variant, official logo) -->
    <button
      type="button"
      class="smrt-connect-ai__siwc"
      data-oai-siwc-button
      disabled={busy || gpt.kind === 'waiting'}
      onclick={() => (gpt.kind === 'use' ? useChatGPT() : signInChatGPT())}
    ><span class="smrt-connect-ai__siwc-logo" aria-hidden="true"><ChatGptLogo /></span><span>{t(M['ui.connect_ai.simple_chatgpt'])}</span></button>
  {/if}
{/snippet}

{#snippet toolRow(tool: ConnectAiState['tools'][number], current: ConnectAiState)}
  {@const action = toolAction(tool, current, t)}
  <li class="smrt-connect-ai__tool">
    <div class="smrt-connect-ai__what">
      <strong>{tool.label}</strong>
      {#if tool.tool === 'codex'}<span class="smrt-app-shell__muted">{t(M['ui.connect_ai.codex_description'])}</span>{/if}
      <span class="smrt-app-shell__muted">
        {#if !tool.installed}
          {t(M['ui.connect_ai.missing'])}
        {:else if tool.signedIn === null}
          {t(M['ui.connect_ai.unknown'])}
        {:else if tool.signedIn && tool.ready !== true}
          {t(M['ui.connect_ai.unusable'])}
        {:else if tool.signedIn}
          {t(tool.version ? M['ui.connect_ai.ready_version'] : M['ui.connect_ai.signed_in'], { version: tool.version ?? '' })}
        {:else}
          {t(M['ui.connect_ai.signed_out'])}
        {/if}
      </span>
      {#if tool.startError}<p role="alert">{t(M[`ui.connect_ai.${tool.startError}`])}</p>{/if}
    </div>
    {#if action.kind === 'install'}
      <a
        class="smrt-app-shell__btn"
        href={safeHref(tool.installUrl) ?? undefined}
        target="_blank"
        rel="noopener noreferrer"
      >{action.label}<span class="smrt-app-shell__sr-only"> {t(M['ui.connect_ai.compact_install_context'], { tool: tool.label ?? '' })}</span></a>
    {:else if action.kind === 'in-use'}
      <span class="smrt-app-shell__badge smrt-app-shell__badge-ok">{action.label}</span>
    {:else}
      <Button
        type="button"
        class="smrt-app-shell__btn {action.kind === 'use' || action.kind === 'sign-in' ? 'smrt-app-shell__btn-primary' : ''}"
        disabled={busy || action.kind === 'waiting'}
        onclick={() => (action.kind === 'retry' ? refresh() : use(tool))}
      >{action.label}</Button>
    {/if}
  </li>
{/snippet}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell__sr-only { position: absolute; inline-size: 0.0625rem; block-size: 0.0625rem; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .smrt-connect-ai__tools {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .smrt-connect-ai__tool {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-3);
    padding-block: var(--smrt-spacing-2);
  }
  .smrt-connect-ai__what {
    display: flex;
    flex-direction: column;
    min-inline-size: 12rem;
    flex: 1 1 12rem;
  }
  .smrt-connect-ai__row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
  }
  .smrt-connect-ai__model {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    margin-block-start: var(--smrt-spacing-2);
    max-inline-size: 18rem;
  }
  .smrt-connect-ai__legal,
  .smrt-connect-ai__advanced,
  .smrt-connect-ai__api {
    margin-block: var(--smrt-spacing-3) 0;
  }
  .smrt-connect-ai__note {
    margin-block-start: var(--smrt-spacing-3);
  }
  .smrt-connect-ai__simple {
    display: grid;
    gap: var(--smrt-spacing-4);
    margin-block-start: var(--smrt-spacing-3);
  }
  .smrt-connect-ai__simple p,
  .smrt-connect-ai__simple ul {
    margin: 0;
  }
  .smrt-connect-ai__group {
    margin: 0 0 var(--smrt-spacing-2);
  }
  .smrt-connect-ai__managed {
    margin-block-start: var(--smrt-spacing-4);
  }
  /* One column in the order given; two from 40rem. */
  .smrt-connect-ai__choices {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-3);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  @media (min-width: 40rem) {
    .smrt-connect-ai__choices {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .smrt-connect-ai__other details > summary { cursor: pointer; }
  /* OpenAI's approved Continue with ChatGPT button: logo at the start, label beside it (colors: theme layer). */
  .smrt-connect-ai__siwc {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
    min-block-size: 2.75rem;
    padding-inline: 1.25rem;
    cursor: pointer;
  }
  .smrt-connect-ai__siwc:disabled {
    cursor: default;
  }
  .smrt-connect-ai__siwc-logo {
    display: inline-flex;
  }
  .smrt-connect-ai__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-connect-ai__root ul {
    display: grid;
    gap: var(--smrt-spacing-3);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .smrt-connect-ai__title {
    margin: 0;
  }
  .smrt-connect-ai__root > p {
    margin: 0;
  }
  /* The root's own gap spaces the groups. */
  .smrt-connect-ai__root .smrt-connect-ai__managed {
    margin: 0;
  }
  .smrt-connect-ai__row, .smrt-connect-ai__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
  }
}

@layer smrt.theme {
  .smrt-connect-ai__group {
    font-size: var(--smrt-typography-body-medium-size, 1rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  /* OpenAI's black variant with its white logo; the edge keeps it visible on a dark page. */
  .smrt-connect-ai__siwc {
    border: thin solid color-mix(in srgb, white 35%, black);
    border-radius: var(--smrt-radius-md, 0.5rem);
    background: black;
    color: white;
    font: inherit;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    /* A theme-edge ring outside the button, so black stays distinct on a dark page; the artwork is untouched. */
    box-shadow: 0 0 0 0.125rem var(--smrt-color-surface), 0 0 0 0.1875rem var(--smrt-color-outline);
  }
  .smrt-connect-ai__siwc:disabled {
    opacity: 0.6;
  }
  .smrt-connect-ai__siwc:focus-visible {
    outline: medium solid white;
    outline-offset: 0.125rem;
  }
  .smrt-connect-ai__root {
    color: var(--smrt-color-on-surface);
  }
  .smrt-connect-ai__root [role='alert'] {
    color: var(--smrt-color-error);
  }
  .smrt-connect-ai__root a {
    color: var(--smrt-color-primary);
  }
}
</style>


{#snippet pendingSignIn()}
  {#if signInUrl}<Button href={signInUrl} target="_blank" rel="noopener noreferrer" variant="secondary">{t(M['ui.connect_ai.open_sign_in'])} {t(M['ui.connect_ai.new_tab'])}</Button>{/if}
  <p>{t(M['ui.connect_ai.expiry'])}</p>
  <Button variant="secondary" disabled={busy} onclick={() => act(async () => {
    if (!client.cancelChatGPT) throw Object.assign(new Error('Cancellation unavailable'), { code: 'chatgpt_cancel_unavailable' });
    await client.cancelChatGPT(active.signal);
    signInUrl = undefined;
    awaitingChatGPT = false;
  })}>{t(M['ui.connect_ai.cancel_sign_in'])}</Button>
{/snippet}
