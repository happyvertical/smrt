<script lang="ts">
import type { ConfirmGateAsk } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { getAbortSignal, tick } from 'svelte';
import { M } from '../i18n/strings.page-action.js';
import {
  type PageActionKit,
  type PageActionScopeOptions,
  type PageActionTool,
  pageActionToolSchema,
  runPageAction,
} from './page-action-tool.js';
import { useWebMcpTool } from './webmcp.svelte.js';

/** One tool of `PageActionTools`. */
interface Props extends PageActionScopeOptions {
  /** The tool as the page offers it now. */
  tool: PageActionTool;
  /** SvelteKit's functions. */
  kit: PageActionKit;
  /** Asks the person. */
  ask: ConfirmGateAsk;
  /** Reads the page's own records again. */
  reload?: () => Promise<void>;
}

const { tool, kit, ask, reload, scope, scopeHeaders, isScopeConflict }: Props =
  $props();
const { t } = useI18n();

// Text, so fresh page data that offers the same tool does not register it anew.
const spec = $derived(
  JSON.stringify({
    name: tool.name,
    description: `${tool.description} The person confirms on the page first.`,
    inputSchema: pageActionToolSchema(tool),
    annotations: {
      readOnlyHint: false,
      destructiveHint: Boolean(tool.confirm.destructive),
      idempotentHint: false,
      openWorldHint: false,
    },
  }),
);

/** Aborts when any of these does, until released. */
function either(...signals: (AbortSignal | undefined)[]) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  for (const signal of signals) {
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort);
  }
  return {
    signal: controller.signal,
    release: () => {
      for (const signal of signals) signal?.removeEventListener('abort', abort);
    },
  };
}

/**
 * One registration of the tool. When it ends, for whatever reason (a Provider
 * policy, a changed schema, the tool or the page going away), a call it took
 * ends with it: the confirm closes as refused and nothing is posted. The same
 * tool offered again is a new registration and does not revive the call.
 */
function registration() {
  // Of the effect in `useWebMcpTool` that calls this and owns the registration.
  const ended = getAbortSignal();
  return {
    ...JSON.parse(spec),
    execute: async (args: unknown, options?: { signal?: AbortSignal }) => {
      const { signal, release } = either(ended, options?.signal);
      try {
        const result = await runPageAction(
          {
            tool: () => (ended.aborted ? undefined : tool),
            kit,
            ask,
            reload: async () => {
              await reload?.();
              // Lets a tool the fresh data no longer offers leave the page.
              await tick();
            },
            scope: () => scope?.(),
            scopeHeaders: (confirmed) => scopeHeaders?.(confirmed) ?? {},
            isScopeConflict: (response) => isScopeConflict?.(response) ?? false,
            words: {
              yes: t(M['ui.page_action.yes']),
              no: t(M['ui.page_action.no']),
              empty: t(M['ui.page_action.empty']),
            },
          },
          args,
          signal,
        );
        return JSON.stringify(result);
      } finally {
        // The registration outlives the call, and takes many.
        release();
      }
    },
  };
}

useWebMcpTool(
  registration,
  // The page asked for these tools and a person confirms each call. A
  // Provider's own `webmcp.effects` policy still wins.
  { effects: ['read', 'write', 'destructive'] },
);
</script>
