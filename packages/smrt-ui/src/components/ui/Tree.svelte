<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

/**
 * Tree — recursive, selectable tree view (generalizes the workspace NavTree).
 *
 * Renders a flat-DOM WAI-ARIA tree (`role="tree"` → `role="treeitem"` with
 * `aria-level`), which keeps full keyboard support simple: roving tabindex, Arrow
 * Up/Down to move between visible items, Right to expand / descend, Left to
 * collapse / ascend, Home/End, and Enter/Space to select.
 */
import { tick, untrack } from 'svelte';
import type { TreeNode } from '../../types-generic';

export interface Props {
  /** Root nodes. */
  nodes: TreeNode[];
  /** Selected node id. */
  selectedId?: string;
  /** Initially expanded node ids. */
  expanded?: string[];
  /** Fired with the selected node id. */
  onselect?: (id: string) => void;
  /** Accessible label for the tree. */
  'aria-label'?: string;
}

const {
  nodes,
  selectedId,
  expanded: initialExpanded = [],
  onselect,
  'aria-label': providedAriaLabel,
}: Props = $props();

const ariaLabel = $derived(providedAriaLabel ?? t('ui.tree.aria_label'));

// Uncontrolled: seed once from the initial prop value.
let expandedSet = $state(new Set(untrack(() => initialExpanded)));
let activeId = $state<string | null>(null);
let itemEls = $state<Array<HTMLDivElement | null>>([]);

interface FlatNode {
  node: TreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
}

const flat = $derived.by(() => {
  const out: FlatNode[] = [];
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      const hasChildren = !!node.children?.length;
      const isExpanded = expandedSet.has(node.id);
      out.push({ node, depth, hasChildren, isExpanded });
      if (hasChildren && isExpanded) walk(node.children ?? [], depth + 1);
    }
  };
  walk(nodes, 0);
  return out;
});

// The treeitem that owns tabindex=0 — active, else selected, else first.
const tabbableId = $derived(activeId ?? selectedId ?? flat[0]?.node.id ?? null);

function setExpanded(id: string, value: boolean) {
  const next = new Set(expandedSet);
  if (value) next.add(id);
  else next.delete(id);
  expandedSet = next;
}

async function focusIndex(index: number) {
  const target = flat[index];
  if (!target) return;
  activeId = target.node.id;
  await tick();
  itemEls[index]?.focus();
}

function select(node: TreeNode) {
  activeId = node.id;
  onselect?.(node.id);
}

function onItemKeydown(event: KeyboardEvent, index: number, item: FlatNode) {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusIndex(Math.min(index + 1, flat.length - 1));
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusIndex(Math.max(index - 1, 0));
      break;
    case 'ArrowRight':
      event.preventDefault();
      if (item.hasChildren && !item.isExpanded) setExpanded(item.node.id, true);
      else if (item.hasChildren) focusIndex(index + 1);
      break;
    case 'ArrowLeft':
      event.preventDefault();
      if (item.hasChildren && item.isExpanded) {
        setExpanded(item.node.id, false);
      } else {
        // Move to parent: nearest preceding item at a shallower depth.
        for (let i = index - 1; i >= 0; i--) {
          if (flat[i].depth < item.depth) {
            focusIndex(i);
            break;
          }
        }
      }
      break;
    case 'Home':
      event.preventDefault();
      focusIndex(0);
      break;
    case 'End':
      event.preventDefault();
      focusIndex(flat.length - 1);
      break;
    case 'Enter':
    case ' ':
      event.preventDefault();
      if (item.hasChildren) setExpanded(item.node.id, !item.isExpanded);
      select(item.node);
      break;
  }
}
</script>

<div role="tree" aria-label={ariaLabel} class="smrt-tree__root" data-smrt-component="Tree">
  {#each flat as item, i (item.node.id)}
    <div
      bind:this={itemEls[i]}
      role="treeitem"
      class="smrt-tree__item"
      class:smrt-tree__selected={selectedId === item.node.id}
      data-smrt-part="item"
      style:padding-left="calc({item.depth} * var(--smrt-spacing-4) + var(--smrt-spacing-2))"
      aria-level={item.depth + 1}
      aria-selected={selectedId === item.node.id}
      aria-expanded={item.hasChildren ? item.isExpanded : undefined}
      tabindex={tabbableId === item.node.id ? 0 : -1}
      onclick={() => {
        if (item.hasChildren) setExpanded(item.node.id, !item.isExpanded);
        select(item.node);
      }}
      onkeydown={(e) => onItemKeydown(e, i, item)}
    >
      {#if item.hasChildren}
        <span class="smrt-tree__twisty" class:smrt-tree__open={item.isExpanded} data-smrt-part="indicator" aria-hidden="true"
          >▸</span
        >
      {:else}
        <span class="smrt-tree__twisty smrt-tree__twisty-leaf" data-smrt-part="indicator" aria-hidden="true"></span>
      {/if}
      <span class="smrt-tree__label" data-smrt-part="label">{item.node.label}</span>
    </div>
  {/each}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-tree__root {
    display: flex;
    flex-direction: column;
  }
  .smrt-tree__item {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    padding-top: var(--smrt-spacing-1);
    padding-bottom: var(--smrt-spacing-1);
    padding-right: var(--smrt-spacing-2);
    cursor: pointer;
    user-select: none;
  }
  .smrt-tree__twisty {
    display: inline-flex;
    width: 1em;
    justify-content: center;
  }
  .smrt-tree__twisty-leaf {
    visibility: hidden;
  }
}

@layer smrt.theme {
  .smrt-tree__item {
    border-radius: var(--smrt-radius-small);
    color: var(--smrt-color-on-surface);
  }
  .smrt-tree__item:hover {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-tree__item:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-tree__item.smrt-tree__selected {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-tree__twisty {
    transition: transform 0.15s ease;
    font-size: 0.75em;
  }
  .smrt-tree__twisty.smrt-tree__open {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-tree__twisty {
      transition: none;
    }
  }
}

</style>
