<script lang="ts">
import type { ConfirmGateAsk } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { onDestroy, tick } from 'svelte';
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

let mounted = true;
onDestroy(() => {
  mounted = false;
});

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

useWebMcpTool(
  () => ({
    ...JSON.parse(spec),
    execute: async (args, options) =>
      JSON.stringify(
        await runPageAction(
          {
            tool: () => (mounted ? tool : undefined),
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
          options?.signal,
        ),
      ),
  }),
  // The page asked for these tools and a person confirms each call. A
  // Provider's own `webmcp.effects` policy still wins.
  { effects: ['read', 'write', 'destructive'] },
);
</script>
