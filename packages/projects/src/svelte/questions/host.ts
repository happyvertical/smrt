/** Context that hands the host's client to route and widget surfaces. */
import { getContext, setContext } from 'svelte';
import type { ProjectQuestionsHost } from './types.js';

const KEY = Symbol.for('@happyvertical/smrt-projects:questions-host');

/**
 * Call during component initialisation, above the question screens (usually the
 * app layout). Pass a getter when the host object can change.
 */
export function setProjectQuestionsHost(
  host: ProjectQuestionsHost | (() => ProjectQuestionsHost),
): void {
  setContext(KEY, typeof host === 'function' ? host : () => host);
}

/**
 * Call during initialisation. The returned getter prefers the `host` prop, then
 * the context; it is undefined when neither was supplied.
 */
export function useProjectQuestionsHost(
  prop: () => ProjectQuestionsHost | undefined,
): () => ProjectQuestionsHost | undefined {
  const inherited = getContext<(() => ProjectQuestionsHost) | undefined>(KEY);
  return () => prop() ?? inherited?.();
}
