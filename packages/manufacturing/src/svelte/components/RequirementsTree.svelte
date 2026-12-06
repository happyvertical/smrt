<script lang="ts">
/**
 * RequirementsTree — a read-only view of an exploded bill: each line with its
 * level, component, kind and required quantity, nested under the
 * sub-assembly whose bill it belongs to, and the totals. From a plan
 * (`BomService.planRequirements`) each line also shows the available stock
 * and how much is short; a short sub-assembly that was opened lists what
 * building the shortfall takes.
 *
 * The host adapts the result with `toRequirementTree` and
 * `toRequirementTotals`. This shows facts only: whether to build or buy is
 * the host's decision.
 */

import { Badge } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { formatLocalizedNumber } from '@happyvertical/smrt-ui/i18n/format';
import { M } from '../i18n.js';
import type { RequirementLineView, RequirementTotalView } from '../types.js';
import RequirementsTreeLevel from './RequirementsTreeLevel.svelte';

const i18n = useI18n();
const { t } = i18n;

export interface RequirementsTreeProps {
  /** The top bill's lines, each with the lines walked below it. */
  lines: RequirementLineView[];
  /** Totals per component; omit to hide the table. */
  totals?: RequirementTotalView[];
  /** Accessible name for the tree; defaults to "Requirements". */
  label?: string;
}

const { lines, totals, label }: RequirementsTreeProps = $props();

const showShort = $derived(
  (totals ?? []).some((total) => total.short !== null),
);

function quantity(value: number): string {
  return formatLocalizedNumber(value, {
    locale: i18n.locale,
    options: { maximumFractionDigits: 6 },
  });
}

function componentText(name: string, skuCode: string): string {
  const shown = name || t(M['manufacturing.requirements.unnamed']);
  return skuCode && skuCode !== name ? `${shown} (${skuCode})` : shown;
}
</script>

{#if lines.length === 0}
  <p class="smrt-requirements-tree__empty" data-smrt-component="RequirementsTree">{t(M['manufacturing.requirements.empty'])}</p>
{:else}
  <RequirementsTreeLevel
    {lines}
    label={label ?? t(M['manufacturing.requirements.label'])}
  />
{/if}

{#if totals && totals.length > 0}
  <div class="smrt-requirements-tree__root" data-smrt-component="RequirementsTree">
    <table class="smrt-requirements-tree__totals" data-smrt-part="group">
      <caption>{t(M['manufacturing.requirements.totals_caption'])}</caption>
      <thead>
        <tr>
          <th scope="col">{t(M['manufacturing.requirements.component'])}</th>
          <th scope="col">{t(M['manufacturing.requirements.total_required'])}</th>
          <th scope="col">{t(M['manufacturing.requirements.uom'])}</th>
          {#if showShort}
            <th scope="col">{t(M['manufacturing.requirements.total_short'])}</th>
          {/if}
        </tr>
      </thead>
      <tbody>
        {#each totals as total (total.componentSkuId)}
          <tr>
            <th scope="row">{componentText(total.name, total.skuCode)}</th>
            <td class="smrt-requirements-tree__number" data-smrt-part="cell">{quantity(total.required)}</td>
            <td>{total.uom}</td>
            {#if showShort}
              <td class="smrt-requirements-tree__number" data-smrt-part="cell">
                {#if total.short !== null && total.short > 0}
                  <Badge size="sm" variant="error">{quantity(total.short)}</Badge>
                {:else}
                  {quantity(total.short ?? 0)}
                {/if}
              </td>
            {/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-requirements-tree__empty {
    margin: 0;
  }
  .smrt-requirements-tree__root {
    overflow-x: auto;
    margin-top: 1rem;
  }
  .smrt-requirements-tree__totals {
    width: 100%;
  }
  .smrt-requirements-tree__totals caption {
    padding-bottom: 0.5rem;
  }
  .smrt-requirements-tree__totals th,
  .smrt-requirements-tree__totals td {
    padding: 0.375rem 0.5rem;
  }
}

@layer smrt.theme {
  .smrt-requirements-tree__empty {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
  .smrt-requirements-tree__totals {
    border-collapse: collapse;
  }
  .smrt-requirements-tree__totals caption {
    text-align: start;
    font-weight: var(--smrt-typography-title-medium-weight, 500);
  }
  .smrt-requirements-tree__totals th,
  .smrt-requirements-tree__totals td {
    text-align: start;
    border-bottom: var(--smrt-hairline);
  }
  .smrt-requirements-tree__number {
    font-variant-numeric: tabular-nums;
  }
}

</style>
