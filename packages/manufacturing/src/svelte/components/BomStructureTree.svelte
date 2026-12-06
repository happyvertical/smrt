<script lang="ts">
/**
 * BomStructureTree — a read-only view of one level of a bill: each line's
 * component, kind, quantity and unit. A sub-assembly with its own active bill
 * can be expanded to show that bill, loaded through `loadBill`, to any depth.
 *
 * Used by `BomEditor` to show a sub-assembly's structure without making it
 * editable there; a sub-assembly's bill is edited on its own assembly.
 */

import { Badge, Button } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { formatLocalizedNumber } from '@happyvertical/smrt-ui/i18n/format';
import { M } from '../i18n.js';
import { type BomEditorLine, componentKindLabelKey } from '../types.js';
import BomStructureTree from './BomStructureTree.svelte';

const i18n = useI18n();
const { t } = i18n;

export interface BomStructureTreeProps {
  /** The lines of this level. */
  lines: BomEditorLine[];
  /** Loads a sub-assembly's bill lines by bill id. */
  loadBill?: (bomId: string) => Promise<BomEditorLine[]>;
  /** Bill ids already open above this level; never opened again. */
  ancestors?: readonly string[];
  /** Accessible name for the list. */
  label: string;
}

const {
  lines,
  loadBill,
  ancestors = [],
  label,
}: BomStructureTreeProps = $props();

const uid = $props.id();

type Loaded =
  | { state: 'loading' }
  | { state: 'ready'; lines: BomEditorLine[] }
  | { state: 'failed' };

let open = $state<Record<string, boolean>>({});
let loaded = $state<Record<string, Loaded>>({});

function componentText(line: BomEditorLine): string {
  return line.skuCode && line.skuCode !== line.componentName
    ? `${line.componentName} (${line.skuCode})`
    : line.componentName;
}

async function toggle(line: BomEditorLine) {
  const bomId = line.subBomId;
  if (!bomId || !loadBill) return;
  open[line.id] = !open[line.id];
  if (!open[line.id] || loaded[bomId]?.state === 'ready') return;
  loaded[bomId] = { state: 'loading' };
  try {
    loaded[bomId] = { state: 'ready', lines: await loadBill(bomId) };
  } catch {
    loaded[bomId] = { state: 'failed' };
  }
}
function displayQuantity(value: number): string {
  return formatLocalizedNumber(value, {
    locale: i18n.locale,
    options: { maximumFractionDigits: 6 },
  });
}
</script>

<ul class="smrt-bom-structure-tree__root" aria-label={label} data-smrt-component="BomStructureTree">
  {#each lines as line (line.id)}
    {@const canOpen =
      line.kind === 'assembly' &&
      line.subBomId !== null &&
      loadBill !== undefined &&
      !ancestors.includes(line.subBomId)}
    {@const subId = `${uid}-${line.id}`}
    <li class="smrt-bom-structure-tree__line" data-smrt-part="item">
      <div class="smrt-bom-structure-tree__row" data-smrt-part="row">
        <span class="smrt-bom-structure-tree__component" data-smrt-part="title">{componentText(line)}</span>
        <Badge size="sm" variant={line.kind === 'missing' ? 'error' : 'default'}>
          {t(componentKindLabelKey(line.kind))}
        </Badge>
        <span class="smrt-bom-structure-tree__qty" data-smrt-part="value">{displayQuantity(line.qtyPerUnit)} {line.uom}</span>
        {#if line.kind === 'assembly' && line.subBomId === null}
          <span class="smrt-bom-structure-tree__note" data-smrt-part="description">{t(M['manufacturing.bom_editor.no_bill'])}</span>
        {/if}
        {#if canOpen}
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={open[line.id] ? 'true' : 'false'}
            aria-controls={subId}
            aria-label={t(
              open[line.id]
                ? M['manufacturing.bom_editor.hide_bill_aria']
                : M['manufacturing.bom_editor.show_bill_aria'],
              { component: line.componentName },
            )}
            onclick={() => toggle(line)}
          >
            {t(
              open[line.id]
                ? M['manufacturing.bom_editor.hide_bill']
                : M['manufacturing.bom_editor.show_bill'],
            )}
          </Button>
        {/if}
      </div>
      {#if canOpen && open[line.id] && line.subBomId}
        {@const entry = loaded[line.subBomId]}
        <div id={subId} class="smrt-bom-structure-tree__children" data-smrt-part="list">
          {#if entry?.state === 'ready'}
            <BomStructureTree
              lines={entry.lines}
              {loadBill}
              ancestors={[...ancestors, line.subBomId]}
              label={t(M['manufacturing.bom_editor.sub_bill_label'], { component: line.componentName })}
            />
          {:else if entry?.state === 'failed'}
            <p class="smrt-bom-structure-tree__note" data-smrt-part="description" role="alert">{t(M['manufacturing.bom_editor.load_failed'])}</p>
          {:else}
            <p class="smrt-bom-structure-tree__note" data-smrt-part="description" role="status">{t(M['manufacturing.bom_editor.loading'])}</p>
          {/if}
        </div>
      {/if}
    </li>
  {/each}
</ul>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-bom-structure-tree__root {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .smrt-bom-structure-tree__line {
    padding: 0.25rem 0;
  }
  .smrt-bom-structure-tree__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-bom-structure-tree__note {
    margin: 0;
  }
  .smrt-bom-structure-tree__children {
    margin-inline-start: 1rem;
    padding-inline-start: 0.75rem;
  }
}

@layer smrt.theme {
  .smrt-bom-structure-tree__component {
    font-weight: var(--smrt-typography-title-small-weight, 500);
  }
  .smrt-bom-structure-tree__qty {
    font-variant-numeric: tabular-nums;
  }
  .smrt-bom-structure-tree__note {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-bom-structure-tree__children {
    border-inline-start: 2px solid var(--smrt-color-outline-variant, transparent);
  }
}

</style>
