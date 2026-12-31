import type { ControlInteractionRegistry } from '@happyvertical/smrt-ui/forms';
import { tick, untrack } from 'svelte';

/** One proposal may arrive as several separate changes; wait for a quiet moment. */
const QUIET_MS = 50;

export interface ProposalRevealOptions {
  registry: ControlInteractionRegistry;
  formId: string;
  /** The element whose direct child is the staged review. */
  root: HTMLElement | null;
  enabled: boolean;
}

export interface ProposalReveal {
  /** Proposals to announce, 0 for silence. */
  readonly announced: number;
  /** Wraps one proposal that stages several fields: it is shown once, after the last. */
  during<T>(stage: () => Promise<T>): Promise<T>;
}

/** Whether all of an element can be seen, below any margin kept for a header. */
function inView(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  const margin = Number.parseFloat(getComputedStyle(element).scrollMarginTop);
  let top = 0;
  let bottom = window.innerHeight;
  for (let at = element.parentElement; at; at = at.parentElement) {
    if (at === document.body || at === document.documentElement) break;
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(at).overflowY)) {
      continue;
    }
    const clip = at.getBoundingClientRect();
    top = Math.max(top, clip.top);
    bottom = Math.min(bottom, clip.bottom);
  }
  // A review taller than the screen counts while the person is inside it.
  if (box.top <= top && box.bottom >= bottom) return true;
  return box.top >= top + (margin || 0) && box.bottom <= bottom;
}

/** Opens what hides the review and scrolls to it. Never moves focus. */
function reveal(review: HTMLElement): void {
  for (
    let details = review.closest('details');
    details;
    details = details.parentElement?.closest('details') ?? null
  ) {
    details.open = true;
  }
  if (inView(review)) return;
  const calm =
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  review.scrollIntoView?.({
    block: 'start',
    // `instant`, not `auto`: `auto` follows a page's own smooth scrolling.
    behavior: calm ? 'instant' : 'smooth',
  });
}

/**
 * Brings an agent's proposal to the person when its review is off screen or
 * inside a closed `<details>` (#6588). Shared by `Form` and `FormScope`.
 */
export function useProposalReveal(
  options: () => ProposalRevealOptions,
): ProposalReveal {
  let announced = $state(0);
  let holds = 0;
  let waiting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;

  const staged = () => {
    const { registry, formId } = options();
    return registry.list(formId).filter(({ state }) => state.staged).length;
  };

  async function show(): Promise<void> {
    waiting = false;
    await tick();
    if (destroyed) return;
    const { root, enabled } = options();
    const review = root?.querySelector<HTMLElement>(
      ':scope > [data-staged-control-review]',
    );
    if (!enabled || !review) return;
    reveal(review);
    // Emptied first, so a second proposal of the same size is announced too.
    announced = 0;
    await tick();
    if (!destroyed) announced = staged();
  }

  function schedule(): void {
    clearTimeout(timer);
    if (holds === 0) timer = setTimeout(show, QUIET_MS);
  }

  $effect(() => {
    const { registry, formId, enabled } = options();
    if (!enabled) return;
    const stop = registry.subscribe((event) => {
      if (event.identity.formId !== formId) return;
      if (event.type === 'staged' && event.context?.source === 'agent') {
        waiting = true;
        schedule();
      } else if (untrack(() => announced) > 0 && staged() === 0) {
        announced = 0;
      }
    });
    return () => {
      stop();
      clearTimeout(timer);
      waiting = false;
      announced = 0;
    };
  });
  $effect(() => () => {
    destroyed = true;
  });

  return {
    get announced() {
      return announced;
    },
    async during(stage) {
      holds += 1;
      try {
        return await stage();
      } finally {
        holds -= 1;
        if (waiting) schedule();
      }
    },
  };
}
