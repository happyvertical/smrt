/**
 * A WebMCP tool name can be registered once per document, and several question
 * screens can be mounted together. The first mounted one registers; when it
 * goes, the next takes over.
 */
import { untrack } from 'svelte';

const mounted = $state<{ ids: symbol[] }>({ ids: [] });

/** Call during component initialisation. True while this instance registers. */
export function useToolOwnership(): () => boolean {
  const id = Symbol('project-question-tools');
  const untrackedIds = () => untrack(() => mounted.ids);
  $effect(() => {
    mounted.ids = [...untrackedIds(), id];
    return () => {
      mounted.ids = untrackedIds().filter((entry) => entry !== id);
    };
  });
  return () => mounted.ids[0] === id;
}
