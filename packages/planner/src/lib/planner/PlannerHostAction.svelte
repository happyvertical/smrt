<script lang="ts">
import type { PlannerDisplayMessage } from '../i18n/stock.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import {
  shellTargetAction,
  tryUseShellTargets,
} from '@happyvertical/smrt-svelte/workspace';
import { Button } from '@happyvertical/smrt-ui';
import type { BrowserAssistantTransport } from '../assistant/transport.ts';
import type { PlannerController } from './commands/index.ts';
import { capturePlannerExport } from './export-context.ts';
import { plannerController } from './instance.ts';
import type { PlannerExportAction } from './types.ts';

interface Props {
  action: PlannerExportAction;
  controller?: PlannerController;
  nativeAssistant?: BrowserAssistantTransport;
}
let {
  action,
  controller = plannerController,
  nativeAssistant,
}: Props = $props();
const target = shellTargetAction(tryUseShellTargets());
let pending = $state(false);
let busy = $state(false);
let error = $state<PlannerDisplayMessage>('');
$effect(() => {
  busy = nativeAssistant?.busy ?? false;
  return nativeAssistant?.subscribeConversation(() => {
    busy = nativeAssistant?.busy ?? false;
  });
});
async function run() {
  if (pending || busy) return;
  error = '';
  pending = true;
  try {
    await action.run(capturePlannerExport(controller, nativeAssistant));
  } catch (cause) {
    error =
      cause instanceof Error
        ? cause.message
        : {
            key: M['planner.copy.the_action_could_not_finish_try_again_7a01dd'],
          };
  } finally {
    pending = false;
  }
}
</script>

<div use:target={'item:planner-host-action'} class="smrt-planner-host-action__root" data-planner-host-action data-smrt-component="PlannerHostAction">
  <Button disabled={pending || busy} onclick={run}>{action.label}</Button>
  {#if error}<span class="smrt-planner-host-action__error" role="alert" data-smrt-part="error">{i18n.message(error)}</span>{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-planner-host-action__root {
    position: relative;
    flex-shrink: 0;
  }
  .smrt-planner-host-action__error {
    position: absolute;
    inset-block-start: 100%;
    inset-inline-end: 0;
    inline-size: min(20rem, 80vw);
    padding: var(--smrt-spacing-2);
    z-index: var(--smrt-z-index-popover);
  }
}

@layer smrt.theme {
  .smrt-planner-host-action__error {
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
  }
}

</style>
