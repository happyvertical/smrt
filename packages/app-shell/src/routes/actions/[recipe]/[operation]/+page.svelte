<script lang="ts">
import { OperationForm } from '@happyvertical/smrt-svelte/operations';
import {
  MAX_FORM_ROWS,
  type OperationChoice,
  parseOperationForm,
} from '@happyvertical/smrt-svelte/operations/forms';
import { Button } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { tick, untrack } from 'svelte';
import { ApiError, api, isPendingApproval } from '#lib/ui/api.js';
import { DEPENDS } from '#lib/ui/events.js';
import { modelHref } from '#lib/ui/menu.js';
import { newRequestKey, resultLines } from '#lib/ui/operation-forms.js';
import { goto, invalidate } from '$app/navigation';
import {
  type Feedback,
  feedbackText,
  literalFeedback,
  ownedFeedback,
} from '../../../../i18n/feedback.js';
import { M as ShellM } from '../../../../i18n/messages.js';
import type { PageProps } from './$types';

const shellT = useShellI18n().t;
let { data }: PageProps = $props();

let values = $state<Record<string, string>>({});
let selected = $state<Record<string, OperationChoice>>({});
// One key per thing recorded: kept when a send fails (trying again must not
// record it twice), replaced once it is done.
let requestKey = $state<string | null>(untrack(() => data.operationId));
let busy = $state(false);
let problem = $state<Feedback | null>(null);
let done = $state<string | null>(null);
let waiting = $state(false);
// What the action answered: a later action may ask for one of these.
let answered: string[] = $state([]);
// What happened is said at the top of a form that may be long: go to it.
let notices: HTMLDivElement | undefined = $state();
const told = () => tick().then(() => notices?.focus());

// Another action on the same page starts blank.
const action = $derived(`${data.recipe}/${data.operation}`);
$effect(() => {
  action;
  untrack(() => {
    values = {};
    selected = {};
    requestKey = data.operationId;
    problem = null;
    done = null;
    waiting = false;
  });
});

// The words `parseOperationForm` may name; the view already holds its labels.
const WORDS = { priceForOne: '', currency: '', date: '' };

async function send(event: SubmitEvent) {
  event.preventDefault();
  if (busy) return;
  const parsed = parseOperationForm(
    data.admitted,
    data.view,
    new FormData(event.currentTarget as HTMLFormElement),
    { ...WORDS, operation: shellT(ShellM['app_shell.actions.request']) },
  );
  done = null;
  waiting = false;
  if (parsed.invalidField) {
    problem = ownedFeedback(ShellM['app_shell.actions.check_field'], {
      field: parsed.invalidField,
    });
    told();
    return;
  }
  if (parsed.emptyList) {
    problem = ownedFeedback(ShellM['app_shell.actions.empty_list']);
    told();
    return;
  }
  busy = true;
  problem = null;
  try {
    const { data: out } = await api(
      `/api/shell/package-operations/${encodeURIComponent(data.recipe)}/${encodeURIComponent(data.operation)}`,
      { method: 'POST', body: parsed.input, target: null },
    );
    answered = [];
    if (isPendingApproval(out)) waiting = true;
    else {
      done = data.view.success || shellT(ShellM['app_shell.actions.done']);
      answered = resultLines((out as { result?: unknown }).result);
    }
    values = {};
    selected = {};
    if (requestKey) requestKey = newRequestKey();
  } catch (e) {
    // A package's own reason ("Insufficient stock") is shown as it was given.
    problem =
      e instanceof ApiError
        ? literalFeedback(e.message)
        : ownedFeedback(ShellM['app_shell.actions.could_not']);
  } finally {
    busy = false;
    told();
  }
  // Refreshing what the pages show is not part of the action: a failure here
  // must never read as "it did not run" once the key has moved on.
  await Promise.all([
    invalidate(DEPENDS.records),
    invalidate(DEPENDS.history),
    invalidate(DEPENDS.approvals),
  ]).catch(() => {});
}
</script>
<svelte:head><title>{data.title}</title></svelte:head>
<div class="smrt-app-shell__page">
  <header class="smrt-app-shell__head">
    <div>
      <a class="smrt-app-shell-action__back" href="/actions">{shellT(ShellM['app_shell.actions.all'])}</a>
      <h1>{data.title}</h1>
    </div>
  </header>
  {#if data.view.consequence}<p class="smrt-app-shell-action__consequence">{data.view.consequence}</p>{/if}
  {#if data.effect === 'destructive'}<p class="smrt-app-shell__alert smrt-app-shell__alert-warn">{shellT(ShellM['app_shell.actions.needs_approval'])}</p>{/if}
  {#each data.missing as gap (gap.model)}
    <p class="smrt-app-shell__alert smrt-app-shell__alert-warn">{shellT(ShellM['app_shell.actions.missing'], { label: gap.label })}{#if gap.addable} <a href={modelHref(gap.model)}>{shellT(ShellM['app_shell.actions.add_first'])}</a>.{/if}</p>
  {/each}
  <div class="smrt-app-shell-action__notices" tabindex="-1" bind:this={notices}>
    {#if problem}<p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{feedbackText(problem, shellT)}</p>{/if}
    {#if done}
      <div class="smrt-app-shell__alert" role="status">
        <p>{done}</p>
        {#if answered.length}
          <ul class="smrt-app-shell-action__answered">
            {#each answered as line, at (at)}<li>{line}</li>{/each}
          </ul>
        {/if}
      </div>
    {/if}
    {#if waiting}<p class="smrt-app-shell__alert" role="status">{shellT(ShellM['app_shell.page.waiting_for_your_approval'])} <a href="/approvals">{shellT(ShellM['app_shell.page.review_the_change'])}</a>.</p>{/if}
  </div>
  <OperationForm view={data.view} bind:values bind:selected operationId={requestKey ?? undefined} pending={busy} onsubmit={send} />
  {#if data.rows && data.rows < MAX_FORM_ROWS}
    <p><Button variant="secondary" onclick={() => goto(`?rows=${(data.rows ?? 1) + 1}`, { replace: true, reset: false })}>{shellT(ShellM['app_shell.actions.add_row'])}</Button></p>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-action__answered {
    margin-block-start: var(--smrt-spacing-xs);
    padding-inline-start: var(--smrt-spacing-md);
  }

  .smrt-app-shell-action__back {
    display: inline-block;
    margin-block-end: var(--smrt-spacing-xs);
  }
}

@layer smrt.theme {
  .smrt-app-shell-action__back {
    font-size: var(--smrt-typography-body-small-size);
  }

  .smrt-app-shell-action__consequence {
    color: var(--smrt-color-on-surface-variant);
  }

  .smrt-app-shell-action__notices:focus {
    outline: none;
  }
}
</style>
