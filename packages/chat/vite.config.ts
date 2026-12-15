import { svelteKitWorkspaceAliases } from './workspace-aliases.js';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import {
  viteWorkspaceAliases,
  workspaceAliasPackageNames,
} from './workspace-aliases.js';

export default defineConfig(async ({ command, mode }) => {
  const isPackageBuild =
    mode === 'library' || process.env.SMRT_PACKAGE_BUILD === '1';

  if (isPackageBuild) {
    const { createPackageConfig } = await import('../../vite.config.base.js');
    const config = createPackageConfig('chat', {
      entries: [
        { name: 'i18n/catalog', source: 'src/i18n/catalog.ts' },
        'ui',
        'playground',
        // Browser-safe SSE client for the streaming chat route (the consume
        // side of chat-stream.ts's contract). Dedicated subpath so widget
        // hosts never pull the server runtime into their bundle.
        'client',
        // Browser-safe assistant-turn wire contract + SSE reader (#2908),
        // shared by the server engine and the AssistantDock.
        'assistant-turn-events',
        // Shared by published Svelte output through a relative root companion.
        'interface-messages',
        'tool-summary',
        'assistant-approvals',
        // Browser-safe helper presentation DTOs. Keep the Profile/SQL adapter
        // in the package root server surface, never in this subpath.
        'helper-preferences',
        // Authenticated data-surface command/ack/event transport adapter.
        'data-surface-bridge',
        // Server-only SvelteKit routes for the AssistantDock (#3368).
        'sveltekit',
        'assistant-conversations',
        'assistant-conversation-operations',
        'engines',
        'headless',
        // Internal agent-runtime surface (S5 #1392): emitted under a dedicated
        // subpath, NOT folded into the package index, so only trusted in-process
        // agent runtimes opt into `sendAgentReply`.
        {
          name: 'internal/agent-runtime',
          source: 'src/internal/agent-runtime.ts',
        }, 'i18n/catalogs'],
      svelte: 'svelte',
      dtsExclude: ['src/lib/server/**/*', 'src/routes/**/*', 'src/app.html'],
    });

    return typeof config === 'function'
      ? await config({ command, mode })
      : config;
  }

  return {
    resolve: {
      alias: viteWorkspaceAliases,
    },
    optimizeDeps: {
      exclude: workspaceAliasPackageNames,
    },
    ssr: {
      noExternal: workspaceAliasPackageNames,
    },
    plugins: [sveltekit({ preprocess: vitePreprocess(), outDir: ".svelte-kit", alias: process.env.SMRT_PACKAGE_BUILD === '1' ? {} : svelteKitWorkspaceAliases })],
  };
});
