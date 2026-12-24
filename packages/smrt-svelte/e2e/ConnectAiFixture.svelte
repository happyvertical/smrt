<!--
  Connect AI as the app shell's welcome page (heading, step card, footer) or,
  with `?variant=settings`, as a Settings section, over a fake client.
  `?ai=` opens a screen, kept in the address as the hosts do. `?managed=` picks
  the local-model state: `multi` (the shipped two models), `installing`,
  `closed` (needs the desktop app) or `none`. `?mac` supplies the built-in
  AI, `?connected` a ChatGPT sign-in in use, `?waiting` one under way, and
  `?servers=none` detects no model server. `?scheme=dark` and `?theme=` mirror
  the shell fixtures.
-->
<script lang="ts">
import { InferenceDefaultView } from '@happyvertical/smrt-inference/svelte';
import { Stepper } from '@happyvertical/smrt-ui';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import ConnectAi from '../src/components/connect-ai/ConnectAi.svelte';
import { connectAiNavigation } from '../src/components/connect-ai/navigation.svelte.js';
import type {
  ConnectAiClient,
  ConnectAiManagedModelState,
  ConnectAiState,
} from '../src/components/connect-ai/types.js';
import '@happyvertical/smrt-ui/themes/styles/all.css';
import '../../app-shell/src/lib/ui/ui.css';

const query = new URLSearchParams(window.location.search);
const theme = query.get('theme') ?? 'smrt';
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const mode = query.get('managed') ?? 'multi';
const connected = query.has('connected');
const waiting = query.has('waiting');
const settings = query.get('variant') === 'settings';
const info: ConnectAiState = {
  engine: connected ? 'chatgpt' : null,
  configured: connected,
  apiReady: false,
  chatgpt: {
    signedIn: connected,
    signingIn: waiting,
    ...(connected ? { account: { label: 'owner@example.test' } } : {}),
  },
  tools: [
    {
      tool: 'claude-code',
      label: 'Claude Code',
      installed: true,
      signedIn: true,
      ready: true,
      login: 'idle',
      installUrl: 'https://code.claude.com/docs/en/setup',
    },
  ],
};
const GB = 1024 ** 3;
const runtime = {
  label: 'llama.cpp b13016',
  license: { id: 'MIT', notice: 'https://example.test/LICENSE' },
  expectedBytes: 17_088_263,
};
const pack = (
  id: string,
  label: string,
  bytes: number,
  verdict: 'comfortable' | 'tight',
  memory: number,
  state: 'license-required' | 'installing' = 'license-required',
) => ({
  availability: {
    target: { id, label, kind: 'managed' as const },
    model: {
      revision: 'r1',
      license: { id: 'Apache-2.0', notice: 'https://example.test/README.md' },
      expectedBytes: bytes,
    },
    runtime,
    readiness: {
      state,
      ...(state === 'installing'
        ? {
            progress: {
              bytesWritten: bytes / 3,
              expectedBytes: bytes + runtime.expectedBytes,
              phase: 'downloading' as const,
            },
          }
        : {}),
    },
  },
  selected: false,
  offer: `${id}-offer`,
  licenseTextUrl: 'https://example.test/LICENSE',
  memory: { requiredBytes: memory, totalBytes: 64 * GB },
  disk: {
    requiredBytes: bytes + runtime.expectedBytes + 256 * 1024 ** 2,
    freeBytes: 512e9,
  },
  fit: {
    verdict,
    estimatedBytes: memory - 3 * GB,
    requiredBytes: memory,
    availableFloorBytes: 2 * GB,
    contextTokens: 8192,
    totalMemoryBytes: 64 * GB,
    availableMemoryBytes: 40 * GB,
    freeDiskBytes: 512e9,
    requiredDiskBytes: bytes,
  },
});
const managedState = (): ConnectAiManagedModelState | undefined => {
  if (mode === 'none') return undefined;
  if (mode === 'closed')
    return {
      availability: null,
      blockedReason: 'desktop-required',
      selected: false,
    };
  const packs = [
    pack(
      'small',
      'Qwen3.5-4B (Q4_K_M)',
      3_413_361_504,
      'comfortable',
      8_120_963_674,
      mode === 'installing' ? 'installing' : 'license-required',
    ),
    pack(
      'large',
      'Qwen4-35B-A3B (UD-Q4_K_M)',
      35_184_587_040,
      'tight',
      47_053_308_928,
    ),
  ];
  return {
    availability: packs[0].availability,
    offer: packs[0].offer,
    selected: false,
    availabilities: packs,
  };
};
const managed = managedState();
const client: ConnectAiClient = {
  state: async () => info,
  connect: async () => {},
  choose: async () => {},
  startChatGPT: async () => ({
    authorizationUrl: 'https://auth.openai.com/fixture',
  }),
  signOutChatGPT: async () => {},
  localServers: async () => ({
    servers:
      query.get('servers') === 'none'
        ? []
        : [
            {
              id: 'ollama',
              label: 'Ollama',
              address: 'localhost:11434',
              available: true,
            },
          ],
    active: null,
  }),
  useLocalServer: async () => {},
  ...(managed
    ? {
        managedLocalModel: {
          state: async () => managed,
          change: async () => managed,
        },
      }
    : {}),
  ...(query.has('mac')
    ? {
        builtInModel: {
          state: async () => ({ state: 'ready' as const, selected: false }),
          use: async () => ({ state: 'ready' as const, selected: true }),
        },
      }
    : {}),
};
// What SvelteKit's `page.url` and `goto` do for the real hosts.
let url = $state.raw(new URL(window.location.href));
const ai = connectAiNavigation(
  () => url,
  (href, { replace }) => {
    window.history[replace ? 'replaceState' : 'pushState'](null, '', href);
    url = new URL(window.location.href);
  },
);
</script>

<svelte:window onpopstate={() => (url = new URL(window.location.href))} />

{#snippet keyForm()}
  <InferenceDefaultView compact defaults={{}} providers={[]} hostedModeAvailable={false} onSaveDefaults={async () => {}} onSaveKey={async () => {}} />
{/snippet}

<ThemeProvider preset={theme as 'smrt'} colorScheme={scheme} persist={false}>
  {#if settings}
    <main class="smrt-app-shell__page welcome">
      <h1>Settings</h1>
      <ConnectAi {client} apiKeyHref="/settings/inference" variant="settings" apiKeyForm={keyForm} bind:screen={ai.screen} />
    </main>
  {:else}
  <main class="smrt-app-shell__page welcome">
    <header>
      <Stepper label="Welcome steps" current="2" steps={[
        { id: '1', label: 'Choose a look' },
        { id: '2', label: 'Connect your AI', disabled: true },
        { id: '3', label: 'How do you start', disabled: true },
      ]} onselect={() => {}} />
      <h1>Connect your AI</h1>
    </header>
    <section class="smrt-app-shell__card" aria-label="Connect your AI">
      {#if ai.screen === 'choices'}<p>Pick one to get started.</p>{/if}
      <ConnectAi {client} apiKeyHref="/settings/inference" variant="onboarding" presentation="compact" apiKeyForm={keyForm} bind:screen={ai.screen} />
    </section>
    <div class="footer">
      {#if ai.screen === 'choices'}<button type="button" class="smrt-app-shell__btn back">← Back</button>{/if}
      <button type="button" class="smrt-app-shell__btn">Skip for now</button>
    </div>
  </main>
  {/if}
</ThemeProvider>

<style>
  .welcome { max-inline-size: 40rem; }
  header { display: grid; gap: 1.5rem; margin-block-end: 1.5rem; }
  h1 { margin: 0; }
  .footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; margin-block-start: 0.75rem; }
  .back { margin-inline-end: auto; }
</style>
