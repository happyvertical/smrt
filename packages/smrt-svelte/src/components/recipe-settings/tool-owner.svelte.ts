/**
 * A WebMCP tool name can be registered once per document. The first mounted
 * screen of a group registers; when it goes, the next takes over.
 */
import { untrack } from 'svelte';

const mounted = $state<{ entries: Array<{ group: string; id: symbol }> }>({
  entries: [],
});

/** Call during component initialisation. True while this instance registers. */
export function useToolOwnership(group: string): () => boolean {
  const id = Symbol(group);
  const current = () => untrack(() => mounted.entries);
  $effect(() => {
    mounted.entries = [...current(), { group, id }];
    return () => {
      mounted.entries = current().filter((entry) => entry.id !== id);
    };
  });
  return () =>
    mounted.entries.find((entry) => entry.group === group)?.id === id;
}
