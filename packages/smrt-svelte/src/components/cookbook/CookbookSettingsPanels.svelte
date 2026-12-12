<!--
  The `settings-panel` surfaces of the cookbook's recipes, in recipe order, for
  the app's settings page. Must be inside `CookbookApp`.
-->
<script lang="ts">
import CookbookSurface from './CookbookSurface.svelte';
import { tryGetCookbookContext } from './context.js';
import type { CookbookSettingsPanel } from './types.js';

export interface Props {
  /**
   * Props for one panel. Return `null` to leave it out, which a host must do
   * for a panel whose data it cannot supply. Default: no props.
   */
  panelProps?: (
    panel: CookbookSettingsPanel,
  ) => Record<string, unknown> | null | undefined;
}

const { panelProps }: Props = $props();
const context = tryGetCookbookContext();
const panels = $derived(
  (context?.shell.settingsPanels ?? []).flatMap((panel) => {
    const props = panelProps ? panelProps(panel) : {};
    return props === null ? [] : [{ panel, props: props ?? {} }];
  }),
);
</script>

{#each panels as { panel, props } (`${panel.recipeId}:${panel.export}`)}
  <section
    class="smrt-cookbook-settings-panels__panel"
    aria-label={panel.label}
    data-smrt-component="CookbookSettingsPanels"
    data-recipe={panel.recipeId}
  >
    <CookbookSurface reference={panel.export} {props} />
  </section>
{/each}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-cookbook-settings-panels__panel {
    min-width: 0;
  }
  .smrt-cookbook-settings-panels__panel + .smrt-cookbook-settings-panels__panel {
    margin-block-start: var(--smrt-spacing-6);
  }
}
</style>
