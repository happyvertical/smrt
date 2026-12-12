<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import {
  type Feedback,
  feedbackText,
  literalFeedback,
  ownedFeedback,
} from '../../i18n/feedback.js';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { fieldSpec, humanize, initialValues, serializeForm } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);

import { ApiError, runMethodTool } from '#lib/ui/api.js';
import { DEPENDS } from '#lib/ui/events.js';
import type { FormValues } from '#lib/ui/fields.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import type { MethodInfo, Target } from '#lib/ui/types.js';
import { invalidate } from '$app/navigation';
import FieldInput from './FieldInput.svelte';

interface Props {
  target: Target;
  className: string;
  name: string;
  method: MethodInfo;
  /** The record the method runs on; null runs it on the model. */
  recordId?: string | null;
}

let { target, className, name, method, recordId = null }: Props = $props();

const uid = `m-${Math.random().toString(36).slice(2, 8)}`;
const paramDefs = $derived(
  Object.fromEntries(
    Object.entries(method.params).map(([k, p]) => [k, { ...p }]),
  ),
);
const specs = $derived(
  Object.entries(paramDefs).map(([k, d]) => fieldSpec(k, d)),
);
let values: FormValues = $state({});
let errors: Record<string, string> = $state({});
let busy = $state(false);
let failure = $state<Feedback | null>(null);
let outcome: { text: string; applied?: number } | null = $state(null);

$effect(() => {
  values = initialValues(paramDefs);
});

async function run(event: SubmitEvent) {
  event.preventDefault();
  failure = null;
  outcome = null;
  const { data, errors: found } = serializeForm(paramDefs, values);
  errors = found;
  if (Object.keys(found).length) return;
  const args: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) if (v !== null) args[k] = v;
  if (recordId) args.id = recordId;
  busy = true;
  try {
    const r = await runMethodTool(className, name, args, fetch, target);
    if (r.isError) {
      failure = r.text
        ? literalFeedback(r.text)
        : ownedFeedback(ShellM['app_shell.method_runner.the_method_failed']);
    } else {
      const shown =
        r.result === undefined ? r.text : JSON.stringify(r.result, null, 2);
      outcome = { text: shown, applied: r.applied };
      await invalidate(DEPENDS.records);
    }
  } catch (e) {
    failure =
      e instanceof ApiError
        ? literalFeedback(e.message)
        : ownedFeedback(ShellM['app_shell.method_runner.the_method_failed']);
  } finally {
    busy = false;
  }
}
</script>

<form class="smrt-app-shell__card smrt-method-runner__root" onsubmit={run} novalidate data-smrt-component="MethodRunner">
  <p class="smrt-method-runner__label" data-smrt-part="label"><strong>{humanize(name)}</strong></p>
  {#if method.description}<p class="smrt-app-shell__muted" data-smrt-part="description">{method.description}</p>{/if}
  {#each specs as spec (spec.name)}
    <FieldInput
      id="{uid}-{spec.name}"
      {spec}
      bind:value={values[spec.name]}
      error={errors[spec.name]}
      disabled={busy}
    />
  {/each}
  <Button type="submit" variant="secondary" size="sm" disabled={busy} data-smrt-part="trigger">
    {busy ? shellT(ShellM["app_shell.method_runner.running"]) : shellT(ShellM["app_shell.methodrunner.run_a7307d"], { value1: humanize(name).toLowerCase() })}
  </Button>
  <div aria-live="polite">
    {#if failure}<Alert variant="error" class="smrt-app-shell__notice"><span data-smrt-part="status">{feedbackText(failure,shellT)}</span></Alert>{/if}
    {#if outcome}
      <Alert variant="success" role={null} class="smrt-app-shell__notice">
        <span data-smrt-part="status">
          {outcome.applied ? shellT(ShellM[outcome.applied===1?'app_shell.method.done_one':'app_shell.method.done_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(outcome.applied)}) : shellT(ShellM['app_shell.method_runner.done'])}
        </span>
      </Alert>
      {#if outcome.text && outcome.text !== 'null'}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling of long output) -->
        <pre class="smrt-app-shell__code" tabindex="0" data-smrt-part="code">{outcome.text}</pre>
      {/if}
    {/if}
  </div>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-method-runner__root {
    margin-block-start: var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-method-runner__label {
    margin: 0;
  }
}

@layer smrt.theme {
}
</style>
