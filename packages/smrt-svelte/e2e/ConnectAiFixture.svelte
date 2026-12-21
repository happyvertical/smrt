<!--
  The onboarding "Connect your AI" step as the app shell's welcome page lays it
  out (heading, step card, footer), over a fake client. `?managed=` picks the
  local-model state: `closed` (qualification-required), `multi` (several
  models, one too large) or `none` (no managed route). `?variant=settings`
  renders the Settings panel (full list) instead; `?servers=one` detects only
  Ollama. `?scheme=dark`,
  `?theme=` and `?plain` (no app-shell stylesheet) mirror the shell fixtures.
-->
<script lang="ts">
import { Stepper } from '@happyvertical/smrt-ui';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import ConnectAi from '../src/components/connect-ai/ConnectAi.svelte';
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
const mode = query.get('managed') ?? 'closed';
const settings = query.get('variant') === 'settings';
const lone = query.get('servers') === 'one';
const info: ConnectAiState = {
  engine: null,
  configured: false,
  apiReady: false,
  chatgpt: { signedIn: false, signingIn: false },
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
const pack = (
  id: string,
  label: string,
  bytes: number,
  extra: Record<string, unknown> = {},
  state = 'license-required',
) => ({
  availability: {
    target: { id, label, kind: 'managed' as const },
    model: {
      revision: 'r1',
      license: { id: 'Apache-2.0', notice: 'https://example.test/license' },
      expectedBytes: bytes,
    },
    readiness: { state: state as 'license-required' },
  },
  selected: false,
  offer: `${id}-offer`,
  memory: { requiredBytes: 8 * GB, totalBytes: 16 * GB },
  disk: { requiredBytes: bytes, freeBytes: 200e9 },
  ...extra,
});
const managedState = (): ConnectAiManagedModelState | undefined => {
  if (mode === 'none') return undefined;
  if (mode === 'closed')
    return {
      availability: pack('gemma-small', 'Gemma 4B', 3.4e9).availability,
      blockedReason: 'qualification-required',
      planned: { label: 'Gemma 4B', expectedBytes: 3.4e9 },
      selected: false,
    };
  const packs = [
    pack('small', 'Qwen 2B', 1.5e9),
    pack('medium', 'Gemma 4B', 3.4e9),
    pack('large', 'Llama 70B', 40e9, {
      blockedReason: 'insufficient-memory',
      memory: { requiredBytes: 48 * GB, totalBytes: 16 * GB },
      offer: undefined,
    }),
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
  startChatGPT: async () => ({}),
  signOutChatGPT: async () => {},
  localServers: async () => ({
    servers: [
      {
        id: 'ollama',
        label: 'Ollama',
        address: 'localhost:11434',
        available: true,
      },
      ...(lone
        ? []
        : [
            {
              id: 'lemonade',
              label: 'Lemonade',
              address: 'localhost:13305',
              available: true,
            },
          ]),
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
};
</script>

<ThemeProvider preset={theme as 'smrt'} colorScheme={scheme} persist={false}>
  {#if settings}
    <main class="smrt-app-shell__page welcome">
      <h1>Settings</h1>
      <ConnectAi {client} apiKeyHref="/settings/inference" variant="settings" />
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
    <section class="smrt-app-shell__card" aria-labelledby="connect-intro">
      <p id="connect-intro">Pick one to get started.</p>
      <ConnectAi {client} apiKeyHref="/settings/inference" variant="onboarding" presentation="compact" additionalProvidersLabel="Other tools" />
    </section>
    <div class="footer">
      <button type="button" class="smrt-app-shell__btn back">← Back</button>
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
