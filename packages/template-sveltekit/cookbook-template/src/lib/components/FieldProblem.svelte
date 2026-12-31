<script lang="ts">
import { tick } from 'svelte';

/**
 * Says what a form still needs. The desktop window does not draw the
 * browser's own validation bubble, so a missed field used to look like a
 * button that does nothing.
 */
let problem = $state<{
  field: HTMLElement;
  message: string;
  top: number;
  left: number;
} | null>(null);
let first: HTMLElement | null = null;

type Checked = HTMLElement & {
  validationMessage?: string;
  labels?: NodeListOf<HTMLLabelElement> | null;
};

function place(field: HTMLElement) {
  const box = field.getBoundingClientRect();
  return {
    top: box.bottom + 6,
    left: Math.max(8, Math.min(box.left, window.innerWidth - 328)),
  };
}

async function oninvalid(event: Event) {
  const field = event.target as Checked;
  event.preventDefault();
  // Every missed field reports in turn; the first is the one to go to.
  if (first) return;
  first = field;
  await tick();
  first = null;
  for (let parent = field.parentElement; parent; parent = parent.parentElement)
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  field.scrollIntoView({ block: 'center' });
  field.focus({ preventScroll: true });
  problem = { field, message: field.validationMessage || '', ...place(field) };
}
function clear(event: Event) {
  if (problem && (event.type !== 'focusin' || event.target !== problem.field))
    problem = null;
}
function follow() {
  if (problem) problem = { ...problem, ...place(problem.field) };
}
$effect(() => {
  const listeners: [string, (event: Event) => void][] = [
    ['invalid', oninvalid],
    ['input', clear],
    ['change', clear],
    ['focusin', clear],
    ['scroll', follow],
  ];
  for (const [name, listener] of listeners)
    document.addEventListener(name, listener, true);
  return () => {
    for (const [name, listener] of listeners)
      document.removeEventListener(name, listener, true);
  };
});
</script>

<svelte:window onresize={follow} />

<div role="alert" class="field-problem-region">
  {#if problem?.message}
    <p class="field-problem" style:top="{problem.top}px" style:left="{problem.left}px" data-smrt-component="FieldProblem">{problem.message}</p>
  {/if}
</div>

<style>
  .field-problem { position: fixed; z-index: 1000; max-inline-size: 20rem; margin: 0; padding: var(--smrt-spacing-2) var(--smrt-spacing-3); border-radius: var(--smrt-radius-md); background: var(--smrt-color-error); color: var(--smrt-color-on-error); font-size: var(--smrt-typography-body-medium-size); box-shadow: var(--smrt-elevation-2, none); }
</style>
