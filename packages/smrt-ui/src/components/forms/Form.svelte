<script lang="ts">
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();

/**
 * Form — the Provider-free base `<form>` primitive.
 *
 * A thin, dependency-free wrapper around the native `<form>` element so domain
 * components have a primitive to adopt instead of hand-rolling raw `<form>`
 * markup (issue #1589). It forwards every native form attribute (including
 * `onsubmit`) and renders its children — no Provider or spoken-input logic. Built-in validation uses the optional
 * standalone i18n context.
 *
 * For the rich, Provider-backed form with field registration and voice input,
 * use `Form` from `@happyvertical/smrt-svelte/forms` instead. This one is the
 * leaf-level building block; that one composes app state on top.
 *
 * `preventDefault` (default `true`) calls `event.preventDefault()` before
 * invoking the consumer's `onsubmit`, so a click/Enter submit runs the handler
 * without a full-page navigation — the near-universal SPA pattern. Pass
 * `preventDefault={false}` to keep native submission (e.g. a GET/POST `action`).
 */
import { type Snippet, untrack } from 'svelte';
import type { HTMLFormAttributes } from 'svelte/elements';
import {
  type ControlInteractionEvent,
  type ControlInteractionRegistry,
  createControlInteractionRegistry,
} from './control-interaction.js';
import { setControlInteractionContext } from './control-interaction-context.js';
import {
  type FormValidationHandle,
  validateBeforeSubmit,
} from './form-validation.js';
import StagedControlReview from './StagedControlReview.svelte';

export interface Props extends Omit<HTMLFormAttributes, 'class'> {
  /** CSS class to apply to the form element. */
  class?: string;
  /** Whether to prevent default form submission behavior. */
  preventDefault?: boolean;
  /** Stable form scope used by voice/chat/tutorial adapters. */
  formId?: string;
  /** Supply a registry to coordinate multiple forms or inspect commands. */
  interactionRegistry?: ControlInteractionRegistry;
  /** Receives registry lifecycle and command events. */
  oninteraction?: (event: ControlInteractionEvent) => void;
  /** Render the built-in human review surface for staged changes. */
  stagedReview?: boolean;
  /**
   * Opt in to validate-before-submit (#5346): each invalid field shows its
   * reason next to it once touched or after a submit attempt, and submit is
   * blocked until the form is valid. Never takes over the POST; pair with
   * `preventDefault={false}` for a native/SvelteKit form-action submit.
   */
  validate?: boolean;
  /** Form controls and content inside the form. */
  children: Snippet;
}

let {
  class: className = '',
  preventDefault = true,
  formId,
  interactionRegistry,
  oninteraction,
  stagedReview = true,
  validate = false,
  id,
  name,
  onsubmit,
  onclick,
  oninput,
  onchange,
  children,
  ...rest
}: Props = $props();

const instanceId = $props.id();
const generatedFormId = `smrt-form-${instanceId}`;
const localInteractionRegistry = createControlInteractionRegistry();
const resolvedFormId = $derived(formId ?? id ?? name ?? generatedFormId);
const resolvedInteractionRegistry = $derived(
  interactionRegistry ?? localInteractionRegistry,
);
let formElement = $state<HTMLFormElement | null>(null);
let validationHandle = $state<FormValidationHandle | null>(null);

setControlInteractionContext({
  get formId() {
    return resolvedFormId;
  },
  get registry() {
    return resolvedInteractionRegistry;
  },
});

$effect(() => {
  if (!oninteraction) return;
  return resolvedInteractionRegistry.subscribe(oninteraction);
});

$effect(() => {
  if (!validate || !formElement) return;
  const handle = untrack(() =>
    validateBeforeSubmit(formElement!, { translate: i18n.t }),
  );
  validationHandle = handle;
  return () => {
    handle.destroy();
    validationHandle = null;
  };
});

$effect(() => {
  validationHandle?.update({ translate: i18n.t, locale: i18n.locale });
});

export function getInteractionRegistry(): ControlInteractionRegistry {
  return resolvedInteractionRegistry;
}

export function getFormId(): string {
  return resolvedFormId;
}

/** Returns the native form while mounted, or null before mount/after unmount. */
export function getFormElement(): HTMLFormElement | null {
  return formElement;
}

function handleSubmit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
  if (preventDefault) event.preventDefault();
  onsubmit?.(event);
}

function recordDirectUserEdit(event: Event) {
  if (!event.isTrusted) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const control = target.closest<HTMLElement>('[data-smrt-control]');
  const controlId = control?.dataset.smrtControl;
  if (!controlId) return;
  resolvedInteractionRegistry.recordUserEdit?.({
    formId: resolvedFormId,
    controlId,
    subject:
      control.dataset.smrtSubjectType && control.dataset.smrtSubjectId
        ? {
            type: control.dataset.smrtSubjectType,
            id: control.dataset.smrtSubjectId,
          }
        : undefined,
  });
}

function handleInput(event: Event & { currentTarget: HTMLFormElement }) {
  try {
    oninput?.(event);
  } finally {
    // Consumer handlers may synchronously normalize the bound value. Capture
    // that final human value even when the handler throws.
    recordDirectUserEdit(event);
  }
}

function handleChange(event: Event & { currentTarget: HTMLFormElement }) {
  try {
    onchange?.(event);
  } finally {
    // Match input semantics for controls that commit via change.
    recordDirectUserEdit(event);
  }
}
</script>

<form
  bind:this={formElement}
  id={id}
  name={name}
  class="form {className}"
  data-smrt-form={resolvedFormId}
  onsubmit={handleSubmit}
  {onclick}
  oninput={handleInput}
  onchange={handleChange}
  {...rest} data-smrt-component="Form"
>
	{@render children()}
  <StagedControlReview
    registry={resolvedInteractionRegistry}
    formId={resolvedFormId}
    {formElement}
    summary={stagedReview}
  />
</form>

<!--
  No base styles: a <form> is `display: block` by default, so an explicit
  `.form { display: block }` rule would only add a specificity floor that ties
  with a consumer's single-class layout override (e.g. `:global(.x){display:flex}`)
  and can win by stylesheet order. The `form` class stays as a stable hook.
-->
