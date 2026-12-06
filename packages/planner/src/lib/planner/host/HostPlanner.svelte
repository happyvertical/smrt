<script lang="ts">
import { M } from '../../i18n/strings.js';
import { usePlannerI18n } from '../../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { onMount } from 'svelte';
import Planner from '../Planner.svelte';
import {
  type CallKitchenTool,
  createHostSession,
  type HostPlan,
  type HostSession,
} from './session.svelte.ts';

/**
 * The planner inside a Kitchen host (an MCP app or widget): the complete
 * `Planner` over a host session that reads and writes the plan through the
 * host's tools, reconnecting while the page is visible.
 */
interface HostPlannerProps {
  /** Calls one of the host's Kitchen tools by name with its arguments. */
  callTool: CallKitchenTool;
  /** A plan the host already holds, received before the first connection. */
  initial?: HostPlan;
  /** Called once the session is mounted, with the session to drive it. */
  onready?: (session: HostSession) => void;
}

let { callTool, initial, onready }: HostPlannerProps = $props();
const session = createHostSession((name, args) => callTool(name, args));
onMount(() => {
  const stop = session.mount();
  if (initial) session.receive(initial);
  const refresh = setInterval(() => {
    const id = session.current?.planId ?? session.pendingPlanId;
    if (
      id &&
      !session.busy &&
      !session.retryable &&
      document.visibilityState === 'visible'
    ) {
      void session.connect(id);
    }
  }, 1500);
  try {
    onready?.(session);
  } catch (cause) {
    session.reportError(cause);
  }
  return () => {
    clearInterval(refresh);
    stop();
  };
});
</script>
{#if session.error}<p role="alert" data-smrt-component="HostPlanner">{session.errorFor(i18n.t, i18n.locale)}</p>{/if}
{#if session.preservedDraft}
  <details data-smrt-component="HostPlanner"><summary>{i18n.t(M["planner.copy.preserved_edit_ed0aa9"])}</summary><textarea readonly value={JSON.stringify(session.preservedDraft, null, 2)} aria-label={i18n.t(M["planner.copy.preserved_cookbook_edit_49e8f3"])}></textarea></details>
  <button type="button" onclick={() => session.dismissPreservedDraft()} data-smrt-component="HostPlanner">{i18n.t(M["planner.copy.dismiss_preserved_edit_b30db5"])}</button>
{/if}
{#if session.retryable}
  <button disabled={session.busy} onclick={() => session.retry()} data-smrt-component="HostPlanner">{i18n.t(M["planner.copy.retry_same_edit_855d05"])}</button>
{/if}
{#if session.current}
  <fieldset disabled={session.locked} aria-busy={session.busy} data-smrt-component="HostPlanner">
    <Planner persistence="host" themeControls={true} />
  </fieldset>
{:else}<p role="status" data-smrt-component="HostPlanner">{i18n.t(M["planner.copy.waiting_for_a_kitchen_plan_a5709a"])}</p>{/if}
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  fieldset {
    padding: 0;
    min-width: 0;
  }
  textarea {
    width: 100%;
    min-height: 12rem;
  }
}

@layer smrt.theme {
  fieldset {
    border: 0;
  }
}

</style>
