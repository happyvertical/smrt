<script lang="ts">
import { AppShell } from '@happyvertical/smrt-svelte/app';
import { opensOnPhone, PhonePages } from '@happyvertical/smrt-svelte/settings';
import type {
  ShellNavItem,
  WorkspaceAccountMenuItem,
} from '@happyvertical/smrt-svelte/workspace';
import { ToastViewport, toaster } from '@happyvertical/smrt-ui';
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { themeScript } from '@happyvertical/smrt-ui/themes';
import { onMount, setContext, untrack } from 'svelte';
import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import { M as ShellM } from '../i18n/messages.js';
import '#lib/ui/ui.css';
import AssistantPanel from '#lib/assistant/AssistantPanel.svelte';
import {
  createAssistantVoice,
  initialVoiceState,
} from '#lib/assistant/voice.js';
import AppearanceSync from '#lib/components/AppearanceSync.svelte';
import AttentionLink from '#lib/components/AttentionLink.svelte';
import ChangesPill from '#lib/components/ChangesPill.svelte';
import ContextHelp from '#lib/components/ContextHelp.svelte';
import { CONTEXT_HELP_CONTROL } from '#lib/components/ContextHelpButton.svelte';
import LimitNotices from '#lib/components/LimitNotices.svelte';
import { helpContextForRoute } from '#lib/help.js';
import { accentStyleTag } from '#lib/ui/accent.js';
import { ApiError, isLimitRefusal } from '#lib/ui/api.js';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import {
  ASSISTANT_OPEN_EVENT,
  assistantOpenKey,
  isFramed,
  planLayout,
  readAssistantOpen,
  shellStorageKey,
  writeAssistantOpen,
} from '#lib/ui/layout.js';
import { LiveUpdates } from '#lib/ui/live.svelte.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import { createLocalizedSignOut } from '#lib/ui/sign-out.js';
import { transactionPrintRoute } from '#lib/ui/transaction-print.js';
import type { LayoutProps } from './$types';

let { data, children }: LayoutProps = $props();
// Match themeScript below: let the provider inherit its prepaint document
// tokens until mount, including when this page was rendered on the server.
setContext('smrt-theme-prepaint', true);
const initialAppearance = $derived(
  data.appearance.saved
    ? {
        preset: data.appearance.preset,
        colorScheme: data.appearance.colorScheme,
        palettePick: data.appearance.palette,
        density: data.appearance.densitySaved
          ? data.appearance.density
          : undefined,
      }
    : undefined,
);
// The element is assembled from pieces: a literal closing script tag inside a
// component's script block would end it.
const lookScript = $derived(
  `<${'script'}>${themeScript({ preset: data.appearance.preset, defaultColorScheme: data.appearance.colorScheme, defaultDensity: data.appearance.density, palette: data.appearance.defaultPalette, initialAppearance })}</${'script'}>`,
);
const localeStore = setI18nContext(createI18nContext(untrack(() => data.i18n)));
const shellT = localeStore.t;
const { changesApi } = $derived(
  createLocalizedChanges(shellT, localeStore.locale),
);
const { buildMenu, userMenuItems } = $derived(
  createLocalizedMenu(shellT, localeStore.locale),
);
const { signOut } = $derived(createLocalizedSignOut(shellT));

$effect(() => {
  if (data.i18n) localeStore.snapshot = data.i18n;
  document.documentElement.lang = data.i18n?.locale ?? 'en';
  document.documentElement.dir = data.direction ?? 'ltr';
});

const live = new LiveUpdates(shellT, () => localeStore.locale);
const pillChanges = $derived(
  data.changes?.batchId === live.appliedBatchId ? null : data.changes,
);

/**
 * The chat reply block's Apply: the owner's own click, on the same digest-pinned
 * route as the Changes waiting page. `applyNow` only says which button was
 * shown; the server decides eligibility itself and refuses (review first) when
 * the batch is not a small, additive, assistant-made change.
 */
async function applyFromChat(applyNow: boolean): Promise<void> {
  const changes = data.changes;
  if (!changes) return;
  try {
    await changesApi.apply(
      changes.digest,
      { generation: changes.generation },
      applyNow ? 'chat' : undefined,
    );
  } catch (e) {
    if (e instanceof ApiError && e.status === 409)
      throw new Error(
        isLimitRefusal(e) ||
          e.message.startsWith("Can't apply yet") ||
          e.message.startsWith('This one needs')
          ? e.message
          : shellT(
              ShellM[
                'app_shell.layout.these_changes_were_different_when_you_last_looked_review_them_then_apply'
              ],
            ),
      );
    throw e;
  }
  toaster.success(shellT(ShellM['app_shell.layout.applied_your_app_is_live']), {
    duration: 8000,
    action: {
      label: shellT(ShellM['app_shell.layout.see_history']),
      run: () => goto('/history'),
    },
  });
  await invalidateAll();
}
// The owner's layout also has the attention queue and the bundled manual.
const attention = $derived('attention' in data ? data.attention : null);
const helpContext = $derived(helpContextForRoute(page.route.id, page.params));
let contextHelp = $state<ReturnType<typeof ContextHelp>>();
setContext(CONTEXT_HELP_CONTROL, () => contextHelp?.getControl());
const hasHelp = $derived('hasHelp' in data && data.hasHelp === true);
const isStaff = $derived(data.description?.staff === true);
const isOwner = $derived(data.description !== null && !isStaff);

// The side menu is the person's app only; Approvals and History live in the
// user menu.
const nav: ShellNavItem[] = $derived(
  data.description && (isOwner || isStaff)
    ? buildMenu(data.description).map((item) => ({
        id: item.id,
        href: item.href,
        label: item.label,
        icon: item.icon,
        description: item.description,
        children: item.children,
      }))
    : [],
);
// A plugin view has no chat of its own: sidebar and content only. The server
// says so for the first document load; a framed page says so itself. Once
// known it stays (a later data refresh does not carry the request header).
let plugin = $state(false);
$effect(() => {
  if (data.embedded) plugin = true;
});
const onboarding = $derived(
  !data.onboardingComplete || page.url.pathname === '/welcome',
);
// The attention and changes links (they lived in the header band) sit with the sidebar.
// The setup and welcome pages are focused flows: no sidebar, rail, edge toggles
// or tab bar. Chrome returns as soon as the owner leaves them.
const focused = $derived(
  page.route.id?.startsWith('/setup') || page.route.id?.startsWith('/welcome'),
);
const printing = $derived(page.route.id === transactionPrintRoute);
/** A paired phone: it opens some pages only, and has no session to end. */
const onPhone = $derived(!!data.phonePages);
const accountItems: WorkspaceAccountMenuItem[] = $derived.by(() => {
  if (!isOwner) return [];
  const items: WorkspaceAccountMenuItem[] = userMenuItems(
    data.description?.pendingApprovals ?? 0,
    {
      attention: attention
        ? attention.ok
          ? attention.count
          : null
        : undefined,
      help: hasHelp,
    },
  );
  if (data.desktopSupportMenu && !data.embedded && !plugin && !focused) {
    items.push({
      id: 'desktop-support',
      href: '/_desktop/support',
      label: shellT('product_kit.report_problem.report_a_problem'),
      reload: true,
    });
  }
  return onPhone
    ? items.filter(
        ({ href }) => href && opensOnPhone(data.phonePages ?? [], href),
      )
    : items;
});
const showStatusLinks = $derived(isOwner && !plugin && !onboarding);
const plan = $derived(planLayout({ owner: isOwner && !onboarding, plugin }));
// The chat column's open/closed choice, kept per owner on this device.
const openKey = $derived(assistantOpenKey(data.session.user?.id));
let panelOpen = $state(false);
let appShell = $state<ReturnType<typeof AppShell>>();
let assistantDraft = $state('');
let voice = $state.raw<ReturnType<typeof createAssistantVoice>>();
let voiceState = $state.raw(initialVoiceState);
const dictationUnavailableMessages = {
  browser: ShellM['app_shell.layout.dictation_unavailable_browser'],
  language: ShellM['app_shell.layout.local_dictation_unavailable'],
  pack: ShellM['app_shell.layout.dictation_unavailable_pack'],
  permission: ShellM['app_shell.layout.microphone_access_denied'],
  capture: ShellM['app_shell.layout.dictation_unavailable_capture'],
  page: ShellM['app_shell.layout.dictation_unavailable_page'],
};

$effect(() => {
  const owner = data.session.user?.id;
  const locale = localeStore.locale;
  if (!owner || !plan.voice || printing || focused || isFramed(window)) return;
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    // Keep this session's controls usable when device storage is blocked.
  }
  const preferred = new Intl.Locale(window.navigator.language || locale);
  const appLocale = new Intl.Locale(locale);
  const language =
    !appLocale.region && preferred.language === appLocale.language
      ? preferred.baseName
      : locale;
  const current = createAssistantVoice(
    window,
    language,
    storage,
    owner,
    (state) => {
      voiceState = state;
    },
    (text) => {
      const prefix = assistantDraft.trimEnd();
      assistantDraft = [prefix, text].filter(Boolean).join(' ').slice(0, 8000);
    },
  );
  voice = current;
  return () => {
    current.destroy();
    voice = undefined;
    voiceState = initialVoiceState;
  };
});

function cancelVoice() {
  voice?.cancel();
}

beforeNavigate(cancelVoice);
onMount(() => {
  window.addEventListener('pagehide', cancelVoice);
  return () => window.removeEventListener('pagehide', cancelVoice);
});

async function signOutWithVoiceStopped() {
  cancelVoice();
  await signOut();
}

let remembered = $state(false);
$effect(() => {
  const key = openKey;
  untrack(() => {
    panelOpen = readAssistantOpen(localStorage, key);
    remembered = true;
  });
});
$effect(() => {
  const open = panelOpen;
  if (remembered)
    writeAssistantOpen(
      localStorage,
      untrack(() => openKey),
      open,
    );
});

// Live updates only make sense for the signed-in owner.
$effect(() => {
  if (!printing && (isOwner || isStaff)) live.start();
  else live.stop();
});
// Toasts sit in the bottom corner of the page's own content region, so the
// docked chat column (composer and Send) is never under one. Without the
// region (setup, plugin frames without chrome) they fall back to the window.
let toastAnchor = $state<HTMLElement | null>(null);
$effect(() => {
  void page.url.pathname;
  void panelOpen;
  void plugin;
  toastAnchor = document.getElementById('smrt-admin-shell-main');
});
onMount(() => {
  if (isFramed(window)) plugin = true;
  // The welcome steps ask for the chat to be open once they finish.
  const open = () => appShell?.openPanel();
  window.addEventListener(ASSISTANT_OPEN_EVENT, open);
  return () => {
    window.removeEventListener(ASSISTANT_OPEN_EVENT, open);
    live.stop();
  };
});
</script>

{#snippet headerEnd()}
  {#if showStatusLinks}<AttentionLink {attention} current={page.url.pathname === '/attention'} />{/if}
  {#if showStatusLinks}<ChangesPill changes={pillChanges} current={page.url.pathname === '/changes'} />{/if}
{/snippet}

<svelte:head>
  {#if !printing}
  <!-- The product accent (config): validated hex only, built on the server. -->
  {@html accentStyleTag(data.accentCss)}
  <!-- The look (the owner's choice over the product's default theme), stamped
       before first paint: validated preset and scheme names only. -->
  {@html lookScript}
  {/if}
</svelte:head>

{#if printing}
  {@render children()}
{:else}
<a class="smrt-app-shell-layout__skip" href="#smrt-admin-shell-main">{shellT(ShellM["app_shell.layout.skip_to_main"])}</a>
<AppShell
  i18n={data.i18n}
  preset={data.appearance.preset}
  colorScheme={data.appearance.colorScheme}
  density={data.appearance.density}
  palette={data.appearance.defaultPalette}
  {initialAppearance}
  loadThemeFontStylesheet={(name) => name === 'happyvertical-fonts.css'
    ? import('@happyvertical/smrt-ui/themes/styles/happyvertical-fonts.css')
    : undefined}
  storageKey={shellStorageKey(data.session.user?.id)}
  title={data.description?.name ?? data.productName ?? shellT(ShellM["app_shell.layout.my_app"])}
  {nav}
  currentHref={page.url.pathname}
  runtimeDiagnostics={isOwner && !onPhone}
  user={data.session.user}
  onSignOut={onPhone ? undefined : signOutWithVoiceStopped}
  settingsHref={isOwner && !onPhone ? '/settings' : undefined}
  accountMenu={{ items: accountItems, theme: true }}
  colorSchemeToggle={false}
  edgeToggles={{ left: true, bottom: data.hideFooterByDefault }}
  config={{
    left: {
      initial: (data.description?.transactions?.length || data.description?.salePosting)
        ? 'expanded'
        : 'collapsed',
    },
    bottom: { visibleByDefault: !data.hideFooterByDefault },
  }}
  sidebarFooterDivider={false}
  phoneTabBar
  chrome={!focused}
  panelEnabled={plan.chat}
  panelLabel={shellT(ShellM["app_shell.layout.assistant"])}
  panelSide="end"
  panelSize={400}
  panelToggle={plan.chat ? { label: shellT(ShellM["app_shell.layout.assistant"]) } : false}
  voiceToggle={plan.voice
    ? {
        label: shellT(ShellM["app_shell.layout.dictate_message"]),
        state: voiceState.dictation,
        unavailableLabel: shellT(dictationUnavailableMessages[voiceState.dictationReason]),
        onpress: () => {
          if (voiceState.dictation === 'off') appShell?.openPanel();
          voice?.toggleDictation();
        },
        playback: {
          label: shellT(ShellM["app_shell.layout.speak_replies"]),
          state: voiceState.playback,
          unavailableLabel: shellT(ShellM["app_shell.layout.local_playback_unavailable"]),
          onpress: () => voice?.togglePlayback(),
        },
      }
    : false}
  slots={showStatusLinks ? { 'leftSidebar.header': headerEnd } : undefined}
  header={false}
  brand={false}
  bind:this={appShell}
  bind:panelOpen
>
  {#snippet panel({ open })}
    <AssistantPanel {open} bind:draft={assistantDraft} beginVoiceReply={() => voice?.beginReply()} oncancelvoice={cancelVoice} owner={data.session.user} changes={data.changes} definition={data.description ?? undefined} onapply={applyFromChat} />
  {/snippet}
  {#if isOwner && !plugin && !onboarding}<LimitNotices notices={data.limitNotices} />{/if}
  {#if data.phonePages}<PhonePages pages={data.phonePages} />{/if}
  {#if isOwner && !onPhone}<AppearanceSync />{/if}
  {#if !focused && !plugin && data.description && helpContext && (isOwner || isStaff)}
    {#key page.url.pathname}
      <ContextHelp bind:this={contextHelp} context={helpContext} manualAvailable={hasHelp} version={data.description.version} externalTrigger />
    {/key}
  {/if}
  {@render children()}
  <!-- Screen readers hear changes made elsewhere (the assistant, another tab). -->
  <div class="smrt-app-shell-layout__sr-only" aria-live="polite" role="status" data-smrt-part="label">{live.announcement}</div>
  {#if (isOwner || isStaff) && live.status === 'reconnecting'}
    <p class="smrt-app-shell-layout__live-note" role="status" data-smrt-part="status">{shellT(ShellM["app_shell.layout.reconnecting_to_your_app"])}</p>
  {/if}
</AppShell>
<ToastViewport anchor={toastAnchor} />
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-layout__skip {
    position: absolute;
    inset-block-start: var(--smrt-spacing-2);
    inset-inline-start: var(--smrt-spacing-2);
    z-index: var(--smrt-z-index-toast);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
    transform: translateY(-300%);
  }
  .smrt-app-shell-layout__skip:focus {
    transform: none;
  }
  .smrt-app-shell-layout__sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .smrt-app-shell-layout__live-note {
    position: fixed;
    inset-block-end: var(--smrt-spacing-md, 0.75rem);
    inset-inline-start: 50%;
    margin: 0;
    padding: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 0.75rem);
    z-index: var(--smrt-z-index-toast);
  }
}

@layer smrt.structure {
  .smrt-app-shell-layout__live-note {
    transform: translateX(-50%);
  }
}

@layer smrt.theme {
  .smrt-app-shell-layout__skip {
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    border: thin solid var(--smrt-color-outline);
  }
  :global(.smrt-admin-shell nav.smrt-tenant-nav a[href] small) {
    color: var(--smrt-color-warning);
  }
  .smrt-app-shell-layout__sr-only {
    border: 0;
  }
  .smrt-app-shell-layout__live-note {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-inverse-surface);
    color: var(--smrt-color-inverse-on-surface);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
