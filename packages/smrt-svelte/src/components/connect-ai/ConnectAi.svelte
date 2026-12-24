<!--
  ConnectAi: choose what runs the assistant. The first screen is a short list
  of plain choices (what is connected sits above it); each choice opens its own
  screen with only what that method needs and a Back control. Onboarding and
  Settings share it. The open screen is the bindable `screen` prop, so a host
  can keep it in the page address (`connectAiNavigation`).
-->
<script lang="ts">
import { L } from '../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount, type Snippet, tick, untrack } from 'svelte';
import { M } from '../../i18n/strings.connect-ai.js';
import { safeHref } from '../overview/markdown.js';
import ChatGptLogo from './ChatGptLogo.svelte';
import ChoiceCard from './ChoiceCard.svelte';
import {
  chatgptAction,
  chatgptDescription,
  engineReady,
  managedModelCanWork,
  toolAction,
} from './client.js';
import LocalServerMark from './LocalServerMark.svelte';
import ManagedLocalModel from './ManagedLocalModel.svelte';
import type {
  ConnectAiBuiltInModelState,
  ConnectAiClient,
  ConnectAiLocalServer,
  ConnectAiManagedModelState,
  ConnectAiScreen,
  ConnectAiState,
} from './types.js';

interface Props {
  /** Authenticated transport, usually createConnectAiClient. No provider clients in the browser. */
  client: ConnectAiClient;
  /** Host's existing inference settings/key form, linked from the API key screen. */
  apiKeyHref: string;
  /**
   * The host's existing API key form (a snippet), shown on the API key screen.
   * Without it that screen links to `apiKeyHref`. The type leaves out Svelte's
   * private marker, which differs between linked checkouts' Svelte versions.
   */
  apiKeyForm?: () => unknown;
  /**
   * Called by the API key screen's button instead of following `apiKeyHref`.
   * @deprecated Pass `apiKeyForm`.
   */
  onUseApiKey?: () => void;
  /**
   * Ignored: other tools have their own screen.
   * @deprecated No replacement.
   */
  additionalProvidersLabel?: string;
  /** `settings` adds the ChatGPT model preference and the link to all AI settings. */
  variant?: 'onboarding' | 'settings';
  /** The open screen. Bind it to follow or drive it; see `connectAiNavigation`. */
  screen?: ConnectAiScreen;
  /** Optional server-loaded snapshot, refreshed on mount and browser focus. */
  initialState?: ConnectAiState;
  /** Reports readiness so an onboarding host can enable its next step. */
  onchange?: (state: ConnectAiState, ready: boolean) => void;
  /** Sign-in polling interval; defaults to 2.5 seconds. */
  pollMs?: number;
  /** Leave out this component's own title: the host already shows one. */
  presentation?: 'compact';
  /** Parent step heading. Reuses its name instead of rendering a second heading. */
  headingId?: string;
  /**
   * Level of the first heading this component renders: its title, or the open
   * screen's heading when the host shows the title. Everything inside nests
   * below it. Defaults to 2; pass the host's heading level plus one.
   */
  headingLevel?: 1 | 2 | 3 | 4;
}

let {
  client,
  apiKeyHref,
  apiKeyForm,
  onUseApiKey,
  variant = 'onboarding',
  screen = $bindable('choices'),
  initialState,
  onchange,
  pollMs = 2500,
  presentation,
  headingId,
  headingLevel = 2,
}: Props = $props();
const keyForm = $derived(apiKeyForm as Snippet | undefined);
const showTitle = $derived(!headingId && presentation !== 'compact');
const level = $derived(headingLevel + (showTitle ? 1 : 0));
const cardLevel = $derived((level + 1) as 2 | 3 | 4 | 5);
let info = $state<ConnectAiState | undefined>(untrack(() => initialState));
let busy = $state(false);
// What failed: a status read clears itself, a refused action stays until the
// next one or until the owner opens another screen.
let failed = $state<'read' | 'action'>();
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
let managedInfo = $state<ConnectAiManagedModelState>();
let builtInInfo = $state<ConnectAiBuiltInModelState>();
// The list waits for these first reads, so a choice never appears and then goes.
let probed = $state(
  untrack(
    () =>
      !client.localServers && !client.managedLocalModel && !client.builtInModel,
  ),
);
const PROBE_WAIT_MS = 3000;
/** Product name, never translated. */
const OLLAMA = 'Ollama';
const awaiting = new Set<string>();
let awaitingChatGPT = false;
/**
 * The sign-in that selects its AI once it completes, and the choice saved when
 * it started. Any later choice, here or elsewhere, wins: `null` after one.
 */
let signInChoice: { ai: string; instead: string } | null | undefined;
const savedChoice = (next = info) =>
  next?.selection ??
  JSON.stringify([
    next?.engine ?? null,
    next?.managedModelActive ?? null,
    next?.stopped ?? null,
  ]);
const chooseOnSignIn = (ai: string) => {
  signInChoice = { ai, instead: savedChoice() };
};
const stillChosen = (ai: string, next: ConnectAiState) =>
  signInChoice?.ai === ai && signInChoice.instead === savedChoice(next);
let root = $state<HTMLElement>();
let screenHeading = $state<HTMLElement>();
const ready = $derived(info ? engineReady(info) : false);
let stopped = false;
let refreshing: Promise<void> | undefined;
let probing: Promise<void> | undefined;
const active = new AbortController();
const titleId = $props.id();
const chatgptName = $derived(t(M['ui.connect_ai.chatgpt']));

const servers = $derived(
  (localInfo?.servers ?? []).filter((server) => server.available),
);
/** An Ollama saved on this computer that the server list does not show. */
const savedOllama = $derived(
  info?.apiLocalProvider === 'ollama' &&
    !servers.some((server) => server.id === 'ollama'),
);
const managedWorks = $derived(
  !!client.managedLocalModel && managedModelCanWork(managedInfo),
);
const packs = $derived(managedInfo?.availabilities ?? []);
const downloading = $derived(
  packs.some((pack) => pack.availability.readiness.state === 'installing') ||
    managedInfo?.availability?.readiness.state === 'installing',
);
const toolLabel = (tool: { tool: string; label?: string }) =>
  tool.label ??
  t(M[tool.tool === 'codex' ? 'ui.connect_ai.codex' : 'ui.connect_ai.claude']);
/** Installed here, or the one already chosen (its screen says what is wrong). */
const tools = $derived(
  !info || info.hosted || info.cliAvailable === false
    ? []
    : info.tools
        .filter((tool) => tool.installed || tool.tool === info?.engine)
        .map((tool) => ({ ...tool, label: toolLabel(tool) })),
);
const unsupportedCli = $derived(
  info?.cliAvailable === false &&
    (info.engine === 'claude-code' || info.engine === 'codex')
    ? toolLabel({ tool: info.engine })
    : undefined,
);
/** The saved API connection is a model server on this computer, not a key. */
const apiServer = $derived(
  localInfo?.servers.find((server) => server.id === localInfo?.active)?.label ??
    (info?.apiLocalProvider === 'ollama' ? OLLAMA : undefined),
);

const builtInReady = $derived(builtInInfo?.state === 'ready');
/** This Mac has its own AI but it cannot answer yet: what to do about it. */
const builtInAdvice = $derived(
  builtInInfo?.state === 'turned-off'
    ? t(M['ui.connect_ai.builtin_off'])
    : builtInInfo?.state === 'preparing'
      ? t(M['ui.connect_ai.builtin_preparing'])
      : undefined,
);
/** Said plainly when the Mac's AI is the one in use and has gone away. */
const builtInNotice = $derived(
  [
    builtInInfo?.selected && !builtInReady
      ? t(M['ui.connect_ai.builtin_lost'])
      : undefined,
    builtInAdvice,
  ]
    .filter(Boolean)
    .join(' '),
);

/** What runs the assistant now, and the screen that changes it. */
const connected = $derived.by(
  ():
    | { screen: ConnectAiScreen; label: string; exact?: string }
    | undefined => {
    if (!info) return undefined;
    if (
      info.builtInModelActive ??
      (!info.engine && builtInInfo?.selected && builtInInfo.state === 'ready')
    )
      return { screen: 'built-in', label: t(M['ui.connect_ai.builtin_name']) };
    const pack =
      packs.find((item) => item.selected)?.availability ??
      (managedInfo?.selected ? managedInfo.availability : undefined);
    if (
      info.managedModelActive ||
      (info.engine === 'api' && pack?.readiness.state === 'ready')
    )
      return {
        screen: 'local',
        label: t(M['ui.connect_ai.local_name']),
        exact: pack?.target.label,
      };
    if (!ready) return undefined;
    if (info.engine === 'chatgpt')
      return { screen: 'chatgpt', label: chatgptName };
    if (info.engine === 'api')
      return apiServer
        ? { screen: 'local', label: apiServer }
        : { screen: 'api-key', label: t(M['ui.connect_ai.key_name']) };
    const tool = tools.find((item) => item.tool === info?.engine);
    return tool && { screen: 'tools', label: tool.label };
  },
);

/** The screen of the owner's saved choice, also while it cannot answer. */
const chosen = $derived.by((): ConnectAiScreen | undefined => {
  if (!info?.selection || !client.stopUsing) return undefined;
  if (connected) return connected.screen;
  if (info.builtInModelActive !== undefined) return 'built-in';
  if (info.managedModelActive !== undefined || !info.engine) return 'local';
  if (info.engine === 'chatgpt') return 'chatgpt';
  if (info.engine === 'api') return apiServer ? 'local' : 'api-key';
  return 'tools';
});

/** The first screen: only what can work here, in a fixed order. */
const choices = $derived.by(() => {
  const list: { screen: ConnectAiScreen; title: string; line: string }[] = [];
  if (!info) return list;
  if (!info.hosted) {
    if (builtInInfo?.state === 'ready')
      list.push({
        screen: 'built-in',
        title: t(M['ui.connect_ai.choice_builtin']),
        line: t(M['ui.connect_ai.choice_builtin_line']),
      });
    list.push({
      screen: 'chatgpt',
      title: t(M['ui.connect_ai.sign_in'], { tool: chatgptName }),
      line: t(
        info.chatgpt.signingIn
          ? M['ui.connect_ai.waiting']
          : M['ui.connect_ai.choice_chatgpt_line'],
      ),
    });
    const found = [
      ...servers.map((server) => server.label),
      ...(savedOllama ? [OLLAMA] : []),
    ];
    // A host that can use a server on this computer says so before one runs.
    if (managedWorks || found.length || client.localServers)
      list.push({
        screen: 'local',
        title: t(M['ui.connect_ai.choice_local']),
        line: downloading
          ? t(M['ui.connect_ai.choice_local_downloading'])
          : found.length
            ? t(M['ui.connect_ai.choice_local_found'], {
                servers: names(found),
              })
            : managedWorks
              ? t(M['ui.connect_ai.choice_local_line'])
              : t(M['ui.connect_ai.choice_local_setup'], { server: OLLAMA }),
      });
  }
  list.push({
    screen: 'api-key',
    title: t(M['ui.connect_ai.choice_key']),
    line: t(M['ui.connect_ai.choice_key_line']),
  });
  return list.filter((choice) => choice.screen !== connected?.screen);
});
const names = (labels: string[]) =>
  new Intl.ListFormat(packageI18n.locale, { type: 'conjunction' }).format(
    labels,
  );

/** The bound screen, or the list when that method does not exist here. */
const current = $derived.by((): ConnectAiScreen => {
  if (!info) return screen;
  const exists = {
    choices: true,
    'built-in':
      !info.hosted &&
      !!client.builtInModel &&
      (!probed || !!builtInInfo?.selected || !!builtInAdvice || builtInReady),
    chatgpt: !info.hosted,
    local:
      !info.hosted &&
      (!!client.managedLocalModel || !!client.localServers || savedOllama),
    'api-key': true,
    tools: tools.length > 0,
  }[screen];
  return exists ? screen : 'choices';
});
let shown = untrack(() => current);
$effect(() => {
  const next = current;
  if (!info) return;
  // The host's address follows when a method does not exist here.
  if (next !== screen) screen = next;
  if (next === shown) return;
  const from = shown;
  shown = next;
  untrack(() => {
    message = '';
    failed = undefined;
    void refresh();
  });
  void tick().then(() => {
    if (stopped) return;
    const target =
      next === 'choices'
        ? (root?.querySelector<HTMLElement>(`[data-screen="${from}"]`) ??
          root?.querySelector<HTMLElement>('[data-screen]') ??
          root)
        : screenHeading;
    target?.focus();
  });
});

/** Read what this computer offers. Never blocks or fails the status itself. */
function probe(): Promise<void> {
  if (stopped || !info || info.hosted) return Promise.resolve();
  probing ??= Promise.all([
    client.localServers?.(active.signal).then(
      // Another host's answer to this address may name no servers at all.
      (next) => {
        if (Array.isArray(next?.servers)) localInfo = next;
      },
      () => undefined,
    ),
    client.managedLocalModel?.state(active.signal).then(
      (next) => (managedInfo = next),
      () => undefined,
    ),
    client.builtInModel?.state(active.signal).then(
      (next) => (builtInInfo = next),
      () => undefined,
    ),
  ]).then(() => {
    probing = undefined;
    probed = true;
  });
  return probing;
}

async function refresh(): Promise<void> {
  if (stopped) return;
  if (refreshing) return refreshing;
  const pending = (async () => {
    try {
      const next = await client.state(active.signal);
      if (stopped) return;
      info = next;
      void probe();
      if (next.chatgpt.signingIn && !recoveredPending) {
        await startChatGPT();
        // Started before this page: what was chosen since is not known, so it
        // is used only where no AI is chosen, and not after "Stop using this".
        if (
          signInChoice === undefined &&
          !next.selection &&
          !next.stopped &&
          !engineReady(next)
        )
          chooseOnSignIn('chatgpt');
      }
      if (!next.chatgpt.signingIn) recoveredPending = false;
      if (failed === 'read') {
        failed = undefined;
        message = '';
      }
      if (!next.chatgpt.signingIn && !awaitingChatGPT) signInUrl = undefined;
      onchange?.(next, engineReady(next));
      if (!busy) await finishSignIns(next);
      chatgptState =
        variant === 'settings' && info?.chatgpt.signedIn
          ? await client.modelState?.(active.signal).catch(() => undefined)
          : undefined;
    } catch (error) {
      if (!stopped && failed !== 'action') {
        failed = 'read';
        message =
          client.errorMessage?.(error) ?? (() => t(M['ui.connect_ai.error']));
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

/**
 * A sign-in the owner started here selects its AI once it completes, unless
 * they have chosen another since. Then it is only signed in, ready to use.
 */
async function finishSignIns(next: ConnectAiState) {
  for (const tool of next.tools) {
    if (!awaiting.has(tool.tool) || tool.login === 'running') continue;
    awaiting.delete(tool.tool);
    if (tool.signedIn) {
      if (
        tool.ready !== true ||
        next.engine === tool.tool ||
        !stillChosen(tool.tool, next)
      )
        continue;
      await client.connect(tool.tool, active.signal);
      info = await client.state(active.signal);
      onchange?.(info, engineReady(info));
    } else {
      message = () =>
        t(L['ui.connect_ai.tool_sign_in_failed'], { label: toolLabel(tool) });
      failed = 'action';
    }
  }
  if (awaitingChatGPT && !next.chatgpt.signingIn) {
    awaitingChatGPT = false;
    signInUrl = undefined;
    if (next.chatgpt.signedIn) {
      // Done: the "finish signing in" note no longer applies.
      message = '';
      failed = undefined;
      if (!stillChosen('chatgpt', next)) return;
      await client.choose('chatgpt', active.signal);
      info = await client.state(active.signal);
      onchange?.(info, engineReady(info));
    } else {
      message =
        next.chatgpt.error?.message ??
        (() =>
          t(
            L[
              'ui.localized.connect_ai.sign_in_with_chatgpt_did_not_finish_try_again'
            ],
          ));
      failed = 'action';
    }
  }
}

async function act(action: () => Promise<unknown>) {
  if (busy || stopped) return;
  busy = true;
  failed = undefined;
  try {
    await refreshing;
    await action();
    await refresh();
  } catch (error) {
    if (!stopped) {
      failed = 'action';
      message =
        (error as { code?: unknown })?.code === 'chatgpt_cancel_unavailable'
          ? () => t(M['ui.connect_ai.cancel_unavailable'])
          : (client.errorMessage?.(error) ??
            (() => t(M['ui.connect_ai.error'])));
    }
  } finally {
    if (!stopped) {
      busy = false;
      if (awaiting.size || awaitingChatGPT) void refresh();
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
  awaitingChatGPT = true;
}

async function use(tool: ConnectAiState['tools'][number]) {
  const label = toolLabel(tool);
  message = () => t(L['ui.connect_ai.checking'], { label });
  await act(async () => {
    const result = client.connectOutcome
      ? await client.connectOutcome(tool.tool, active.signal)
      : await client.connect(tool.tool, active.signal);
    if (result?.result === 'missing') {
      message = () => t(L['ui.connect_ai.not_installed'], { label });
      failed = 'action';
    } else if (
      result?.result === 'ready' ||
      (tool.signedIn && tool.ready === true)
    ) {
      signInChoice = null;
      message = () => t(L['ui.connect_ai.connected'], { label });
    } else {
      awaiting.add(tool.tool);
      chooseOnSignIn(tool.tool);
      message = () => t(L['ui.connect_ai.finish'], { label });
    }
  });
}
const useChatGPT = () =>
  act(async () => {
    signInChoice = null;
    await client.choose('chatgpt', active.signal);
    message = () => t(L['ui.localized.connect_ai.using_chatgpt']);
  });
const signInChatGPT = () =>
  act(async () => {
    message = () =>
      t(L['ui.localized.connect_ai.opening_chatgpt_in_your_browser']);
    await startChatGPT();
    chooseOnSignIn('chatgpt');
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
    signInChoice = null;
    await client.useLocalServer?.(server.id, active.signal);
    message = () =>
      t(M['ui.connect_ai.simple_using'], { server: server.label });
  });
const useBuiltIn = () =>
  act(async () => {
    signInChoice = null;
    builtInInfo = await client.builtInModel?.use(active.signal);
    if (!builtInInfo?.selected) throw new Error('Selection was not confirmed');
    message = () =>
      t(L['ui.connect_ai.connected'], {
        label: t(M['ui.connect_ai.builtin_name']),
      });
  });
const stopUsing = () => {
  // Capture the choice shown before act() waits for an in-flight refresh.
  const selection = info?.selection;
  return act(async () => {
    if (!selection) return;
    signInChoice = null;
    // An older answer must not bring the choice back afterwards.
    await probing;
    try {
      await client.stopUsing?.(selection, active.signal);
    } catch (error) {
      await refresh();
      throw error;
    }
    if (builtInInfo) builtInInfo = { ...builtInInfo, selected: false };
    await refresh();
    if (stopped) return;
    screen = 'choices';
    // Opening a screen clears the message.
    await tick();
    message = () => t(M['ui.connect_ai.stopped']);
  });
};
const cancelSignIn = () =>
  act(async () => {
    if (!client.cancelChatGPT)
      throw Object.assign(new Error('Cancellation unavailable'), {
        code: 'chatgpt_cancel_unavailable',
      });
    await client.cancelChatGPT(active.signal);
    signInUrl = undefined;
    awaitingChatGPT = false;
    message = '';
  });
const useApi = () => {
  // Capture the displayed choice before act() waits for an in-flight refresh.
  const local = info?.apiLocalProvider === 'ollama';
  const revision = info?.apiLocalRevision;
  return act(async () => {
    signInChoice = null;
    if (local) {
      if (!revision) throw new Error('Missing local engine revision');
      await client.choose('api', active.signal, revision);
    } else {
      await client.choose('api', active.signal);
    }
    message = () =>
      local
        ? t(M['ui.connect_ai.simple_using'], { server: OLLAMA })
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
  const waited = setTimeout(() => (probed = true), PROBE_WAIT_MS);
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
      else if (downloading && current === 'choices') void probe();
    },
    Math.max(250, pollMs),
  );
  return () => {
    stopped = true;
    active.abort();
    clearInterval(timer);
    clearTimeout(waited);
    window.removeEventListener('focus', focus);
  };
});
</script>

<section class="smrt-connect-ai__root" data-smrt-component="ConnectAi" data-variant={variant} aria-label={showTitle || headingId ? undefined : t(M['ui.connect_ai.title'])} aria-labelledby={headingId ?? (showTitle ? titleId : undefined)} aria-busy={busy} bind:this={root} tabindex="-1">
  {#if showTitle}<svelte:element this={`h${headingLevel}`} id={titleId} class="smrt-connect-ai__title">{t(M['ui.connect_ai.title'])}</svelte:element>{/if}
  {#if current !== 'choices'}
    <div class="smrt-connect-ai__quiet"><Button variant="ghost" size="sm" onclick={() => (screen = 'choices')}><span class="smrt-connect-ai__arrow" aria-hidden="true">←</span> {t(M['ui.connect_ai.back'])}</Button></div>
  {/if}
  {#if !info}
    {#if !failed}<p role="status">{t(M['ui.connect_ai.compact_loading'])}</p>{/if}
  {:else if current === 'choices'}
    {@render choiceList()}
  {:else}
    {#if current === 'built-in'}{@render builtInScreen()}
    {:else if current === 'chatgpt'}{@render chatgptScreen(info)}
    {:else if current === 'local'}{@render localScreen(info)}
    {:else if current === 'api-key'}{@render keyScreen(info)}
    {:else}{@render toolsScreen(info)}{/if}
  {/if}

  <p class="smrt-connect-ai__note" role={failed ? 'alert' : 'status'} hidden={!visibleMessage}>{visibleMessage}</p>
  {#if failed === 'read'}
    <div><Button variant="secondary" disabled={busy} onclick={() => { recoveredPending = false; void refresh(); }}>{t(M['ui.connect_ai.retry'])}</Button></div>
  {/if}
  <p class="smrt-connect-ai__sr-only" role="status">{ready ? t(M['ui.connect_ai.ready']) : ''}</p>
</section>

{#snippet heading(text: string)}
  <svelte:element this={`h${level}`} class="smrt-connect-ai__heading" bind:this={screenHeading} tabindex="-1">{text}</svelte:element>
{/snippet}

{#snippet connectedBadge()}
  <Badge variant="success" size="sm"><span aria-hidden="true">✓</span>&nbsp;{t(M['ui.connect_ai.simple_connected'])}</Badge>
{/snippet}

{#snippet stopChoice(stays: string)}
  {#if chosen === current}
    <div class="smrt-connect-ai__actions">
      <Button variant="secondary" disabled={busy} aria-describedby="{titleId}-stop" onclick={stopUsing}>{t(M['ui.connect_ai.stop'])}</Button>
      <span id="{titleId}-stop" class="smrt-connect-ai__fine">{stays}</span>
    </div>
  {/if}
{/snippet}

{#snippet choiceList()}
  {#if unsupportedCli}<p role="status">{t(M['ui.connect_ai.cli_unavailable'], { tool: unsupportedCli })}</p>{/if}
  {#if !probed && !info?.hosted}
    <p role="status">{t(M['ui.connect_ai.compact_loading'])}</p>
  {:else}
    {#if connected}
      {@const target = connected.screen}
      <Card padding="sm" role="group" aria-labelledby="{titleId}-connected">
        <div class="smrt-connect-ai__row">
          <div class="smrt-connect-ai__row"><span class="smrt-connect-ai__option-text"><strong id="{titleId}-connected">{connected.label}</strong>{#if connected.exact}<span class="smrt-connect-ai__fine">{connected.exact}</span>{/if}</span>{@render connectedBadge()}</div>
          <Button variant="secondary" size="sm" data-screen={target} aria-describedby="{titleId}-connected" onclick={() => (screen = target)}>{t(M['ui.connect_ai.simple_change'])}</Button>
        </div>
      </Card>
      {#if choices.length}<p>{t(M['ui.connect_ai.something_else'])}</p>{/if}
    {/if}
    {#if builtInInfo?.selected && builtInNotice}<p role="status">{builtInNotice}</p>{/if}
    <ul class="smrt-connect-ai__choices" aria-label={t(M['ui.connect_ai.options'])}>
      {#each choices as choice (choice.screen)}
        <li>
          <!-- raw-primitive-allow: a large pressable choice whose title and one-line explanation are the target; Button is a single-line label -->
          <button type="button" class="smrt-connect-ai__option" data-screen={choice.screen} onclick={() => (screen = choice.screen)}>
            <span class="smrt-connect-ai__option-text"><strong>{choice.title}</strong> <span>{choice.line}</span></span>
            <span class="smrt-connect-ai__arrow" aria-hidden="true">→</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if builtInAdvice && !builtInInfo?.selected}<p class="smrt-connect-ai__fine" role="status">{builtInAdvice}</p>{/if}
    {#if tools.length && connected?.screen !== 'tools'}
      <div class="smrt-connect-ai__quiet"><Button variant="ghost" size="sm" data-screen="tools" onclick={() => (screen = 'tools')}>{t(M['ui.connect_ai.choice_tools'], { tools: names(tools.map((tool) => tool.label)) })}</Button></div>
    {/if}
  {/if}
{/snippet}

{#snippet builtInScreen()}
  {@render heading(t(M['ui.connect_ai.choice_builtin']))}
  <p>{t(M['ui.connect_ai.builtin_note'])}</p>
  <p>{t(M['ui.connect_ai.builtin_limits'])}</p>
  {#if builtInReady}
    <div>
      {#if builtInInfo?.selected}{@render connectedBadge()}
      {:else}<Button disabled={busy} onclick={useBuiltIn}>{t(M['ui.connect_ai.builtin_use'])}</Button>{/if}
    </div>
  {:else if builtInInfo}
    <p role="status">{builtInNotice}</p>
    <div><Button variant="secondary" disabled={busy} onclick={() => act(probe)}>{t(M['ui.connect_ai.retry'])}</Button></div>
  {/if}
  {@render stopChoice(t(M['ui.connect_ai.stop_builtin']))}
{/snippet}

{#snippet chatgptScreen(data: ConnectAiState)}
  {@const gpt = chatgptAction(data, t)}
  {@const signedIn = data.chatgpt.signedIn}
  {@render heading(t(M['ui.connect_ai.sign_in'], { tool: chatgptName }))}
  <p>{t(M['ui.connect_ai.chatgpt_card_note'])}</p>
  {#if gpt.kind === 'in-use'}<div>{@render connectedBadge()}</div>{/if}
  {#if signedIn}<p>{chatgptDescription(data, t)}</p>{/if}
  {@render stopChoice(t(M['ui.connect_ai.stop_chatgpt']))}
  {#if data.chatgpt.error && !signedIn && !failed}<p role="alert">{data.chatgpt.error.message ?? t(M['ui.connect_ai.sign_in_error'])}</p>{/if}
  {#if signedIn && variant === 'settings' && chatgptState?.models?.length}
    <label class="smrt-connect-ai__model">
      <span>{t(M['ui.connect_ai.model'])}</span>
      <Select disabled={busy} value={chatgptState.model ?? ''} onchange={pickModel}>
        <option value="">{t(M['ui.connect_ai.recommended_model'])}</option>
        {#each chatgptState.models as m (m.id)}
          <option value={m.id}>{m.label}</option>
        {/each}
      </Select>
    </label>
  {/if}
  {#if signedIn || gpt.kind === 'sign-in'}
  <div class="smrt-connect-ai__actions">
    {#if gpt.kind === 'use'}
      <Button disabled={busy} onclick={useChatGPT}>{gpt.label}</Button>
    {:else if gpt.kind === 'sign-in'}
      <!-- OpenAI's approved Continue with ChatGPT button (black variant, white logo). -->
      <!-- raw-primitive-allow: OpenAI's approved sign-in button markup (data-oai-siwc-button, black variant, official logo) -->
      <button type="button" class="smrt-connect-ai__siwc" data-oai-siwc-button disabled={busy} onclick={signInChatGPT}><span class="smrt-connect-ai__siwc-logo" aria-hidden="true"><ChatGptLogo /></span><span>{t(M['ui.connect_ai.simple_chatgpt'])}</span></button>
    {/if}
    {#if signedIn}<Button variant="secondary" disabled={busy} onclick={signOutOfChatGPT}>{t(M['ui.connect_ai.sign_out'])}</Button>{/if}
  </div>
  {/if}
  {#if !signedIn && (data.chatgpt.signingIn || signInUrl)}
    <p role="status">{t(M['ui.connect_ai.waiting'])} {t(M['ui.connect_ai.expiry'])}</p>
    <div class="smrt-connect-ai__actions">
      {#if signInUrl}<Button href={signInUrl} target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.open_sign_in'])}<span class="smrt-connect-ai__sr-only"> {t(M['ui.connect_ai.new_tab'])}</span></Button>{/if}
      <Button variant="secondary" disabled={busy} onclick={cancelSignIn}>{t(M['ui.connect_ai.cancel_sign_in'])}</Button>
    </div>
  {/if}
  <p class="smrt-connect-ai__fine">
    {t(M['ui.connect_ai.compact_legal_before'])}
    <a href="https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations" target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.compact_preview'])}<span class="smrt-connect-ai__sr-only"> {t(M['ui.connect_ai.new_tab'])}</span></a>{t(M['ui.connect_ai.compact_legal_after'])}
  </p>
{/snippet}

{#snippet localScreen(data: ConnectAiState)}
  {@const found = servers.length + (savedOllama ? 1 : 0)}
  {@render heading(t(M['ui.connect_ai.choice_local']))}
  <p>{t(M['ui.connect_ai.managed_stays_local'])}</p>
  {@render stopChoice(t(M['ui.connect_ai.stop_local']))}
  {#if managedWorks && client.managedLocalModel}
    <ul class="smrt-connect-ai__choices">
      <ManagedLocalModel client={client.managedLocalModel} onUsed={async () => { signInChoice = null; await refresh(); await probe(); }} {pollMs} headingLevel={cardLevel} />
    </ul>
  {:else if !found && probed && client.localServers}
    <p role="status">{t(M['ui.connect_ai.local_setup'], { server: OLLAMA })}</p>
    <p>{t(M['ui.connect_ai.local_setup_steps'], { server: OLLAMA })}</p>
    <div class="smrt-connect-ai__actions">
      <Button variant="secondary" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">{t(M['ui.connect_ai.local_setup_get'], { server: OLLAMA })}<span class="smrt-connect-ai__sr-only"> {t(M['ui.connect_ai.new_tab'])}</span></Button>
      <Button disabled={busy} onclick={() => void refresh()}>{t(M['ui.connect_ai.retry'])}</Button>
    </div>
  {:else if !found && probed}
    <p role="status">{t(M['ui.connect_ai.managed_none_usable'])}</p>
  {/if}
  {#if found}
    <svelte:element this={`h${cardLevel}`} class="smrt-connect-ai__heading">{t(M['ui.connect_ai.servers_title'])}</svelte:element>
    <ul class="smrt-connect-ai__choices">
      {#each servers as server (server.id)}
        {@const inUse = data.engine === 'api' && localInfo?.active === server.id && connected?.label === server.label}
        <ChoiceCard headingLevel={(cardLevel + 1) as 3 | 4 | 5 | 6} title={server.label} titleId="{titleId}-server-{server.id}" connected={inUse}>
          {#snippet mark()}<LocalServerMark id={server.id} />{/snippet}
          {#snippet description()}<p>{t(M['ui.connect_ai.local_server_note'], { address: server.address })}</p>{/snippet}
          {#snippet actions()}
            {#if !inUse}<Button variant="secondary" disabled={busy} onclick={() => useLocal(server)}>{t(M['ui.connect_ai.compact_use'], { tool: server.label })}</Button>{/if}
          {/snippet}
        </ChoiceCard>
      {/each}
      {#if savedOllama}
        {@const inUse = connected?.screen === 'local' && connected.label === OLLAMA}
        <ChoiceCard headingLevel={(cardLevel + 1) as 3 | 4 | 5 | 6} title={OLLAMA} titleId="{titleId}-ollama" connected={inUse}>
          {#snippet mark()}<LocalServerMark id="ollama" />{/snippet}
          {#snippet description()}<p>{t(M['ui.connect_ai.ollama_saved'])}</p>{/snippet}
          {#snippet actions()}
            {#if !inUse && data.apiReady}<Button variant="secondary" disabled={busy} onclick={useApi}>{t(M['ui.connect_ai.compact_use'], { tool: OLLAMA })}</Button>{/if}
          {/snippet}
        </ChoiceCard>
      {/if}
    </ul>
  {/if}
{/snippet}

{#snippet keyScreen(data: ConnectAiState)}
  {@const saved = data.apiReady && !apiServer}
  {@render heading(t(M['ui.connect_ai.simple_use_key']))}
  <p>{t(M['ui.connect_ai.key_card_note'])}</p>
  {#if connected?.screen === 'api-key'}
    <div class="smrt-connect-ai__actions">{@render connectedBadge()}<span>{t(M['ui.connect_ai.api_saved'])}</span></div>
  {:else if saved}
    <div class="smrt-connect-ai__actions"><Button disabled={busy} onclick={useApi}>{t(M['ui.connect_ai.use_key'])}</Button><span>{t(M['ui.connect_ai.api_saved'])}</span></div>
  {/if}
  {@render stopChoice(t(M['ui.connect_ai.stop_key']))}
  {#if keyForm}
    <!-- Saving a key chooses it, so a sign-in still open no longer does. -->
    <div onsubmitcapture={() => (signInChoice = null)}>{@render keyForm()}</div>
    {#if variant === 'settings'}<div class="smrt-connect-ai__quiet"><Button variant="ghost" size="sm" href={safeHref(apiKeyHref) ?? undefined}>{t(M['ui.connect_ai.compact_advanced'])}</Button></div>{/if}
  {:else}
    <div><Button variant={saved ? 'secondary' : 'primary'} href={onUseApiKey ? undefined : (safeHref(apiKeyHref) ?? undefined)} onclick={onUseApiKey}>{t(M['ui.connect_ai.save_key'])}</Button></div>
  {/if}
{/snippet}

{#snippet toolsScreen(data: ConnectAiState)}
  {@render heading(t(M['ui.connect_ai.tools_title']))}
  <p>{t(M['ui.connect_ai.tools_note'])}</p>
  {@render stopChoice(t(M['ui.connect_ai.stop_tools']))}
  <ul class="smrt-connect-ai__tools" aria-label={t(M['ui.connect_ai.tools_title'])}>
    {#each tools as tool (tool.tool)}
      {@render toolRow(tool, data)}
    {/each}
  </ul>
  <p class="smrt-connect-ai__fine">{t(M['ui.connect_ai.legal'])}</p>
{/snippet}

{#snippet toolRow(tool: ConnectAiState['tools'][number], data: ConnectAiState)}
  {@const action = toolAction(tool, data, t)}
  <ChoiceCard headingLevel={cardLevel} wide title={toolLabel(tool)} titleId="{titleId}-{tool.tool}" connected={action.kind === 'in-use'}>
    {#snippet description()}
      <p>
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
      </p>
      {#if tool.startError}<p role="alert">{t(M[`ui.connect_ai.${tool.startError}`])}</p>{/if}
      {#if tool.login === 'failed' && !failed}<p role="alert">{t(M['ui.connect_ai.sign_in_error'])}</p>{/if}
    {/snippet}
    {#snippet actions()}
      {#if action.kind === 'install'}
        <Button variant="secondary" href={safeHref(tool.installUrl) ?? undefined} target="_blank" rel="noopener noreferrer">{action.label}<span class="smrt-connect-ai__sr-only"> {t(M['ui.connect_ai.compact_install_context'], { tool: toolLabel(tool) })}</span></Button>
      {:else if action.kind !== 'in-use'}
        <Button variant={action.kind === 'retry' ? 'secondary' : 'primary'} disabled={busy || action.kind === 'waiting'} onclick={() => (action.kind === 'retry' ? refresh() : use(tool))}>{action.label}</Button>
      {/if}
    {/snippet}
  </ChoiceCard>
{/snippet}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-connect-ai__root {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-4);
  }
  .smrt-connect-ai__root p,
  .smrt-connect-ai__root ul,
  .smrt-connect-ai__title,
  .smrt-connect-ai__heading {
    margin: 0;
  }
  .smrt-connect-ai__sr-only { position: absolute; inline-size: 0.0625rem; block-size: 0.0625rem; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .smrt-connect-ai__choices,
  .smrt-connect-ai__tools {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-3);
    list-style: none;
    padding: 0;
  }
  .smrt-connect-ai__option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-3);
    inline-size: 100%;
    box-sizing: border-box;
    padding: var(--smrt-spacing-4);
    cursor: pointer;
  }
  .smrt-connect-ai__option-text {
    display: grid;
    gap: var(--smrt-spacing-1);
    min-inline-size: 0;
  }
  .smrt-connect-ai__arrow { display: inline-block; flex: none; }
  .smrt-connect-ai__arrow:dir(rtl) { transform: scaleX(-1); }
  .smrt-connect-ai__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-connect-ai__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  /* Line a borderless button's text up with the text around it. */
  .smrt-connect-ai__quiet { margin-inline-start: calc(-1 * var(--smrt-spacing-3)); }
  .smrt-connect-ai__model {
    display: grid;
    gap: var(--smrt-spacing-1);
    max-inline-size: 18rem;
  }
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
}

@layer smrt.theme {
  .smrt-connect-ai__root {
    color: var(--smrt-color-on-surface);
  }
  /* Focused by script when a screen opens; not a control. */
  .smrt-connect-ai__root:focus,
  .smrt-connect-ai__heading:focus {
    outline: none;
  }
  .smrt-connect-ai__heading {
    font-size: var(--smrt-typography-title-medium-size, 1.125rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-connect-ai__root [role='alert'] {
    color: var(--smrt-color-error);
  }
  .smrt-connect-ai__root a:not([data-smrt-component]) {
    color: var(--smrt-color-primary);
  }
  .smrt-connect-ai__fine {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  .smrt-connect-ai__option {
    border: thin solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-md, 0.5rem);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    font: inherit;
    text-align: start;
  }
  .smrt-connect-ai__option-text > span {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-connect-ai__option:hover {
    border-color: var(--smrt-color-primary);
  }
  .smrt-connect-ai__option:focus-visible {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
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
}
</style>
