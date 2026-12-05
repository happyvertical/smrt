<script lang="ts">
import { untrack } from 'svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import Planner from '../src/lib/planner/Planner.svelte';
import PlannerControls from '../src/lib/planner/PlannerControls.svelte';
import type { PlannerHandle } from '../src/lib/planner/types.ts';
let { store, onready, controls = false }: { store: I18nStore; onready?: (handle: PlannerHandle) => void; controls?: boolean } = $props();
setI18nContext(untrack(() => store));
</script>

{#if controls}
  <PlannerControls persistence="host" tabs={['layout']} {onready} />
{:else}
  <Planner persistence="host" tabs={['specs', 'theme']} {onready} />
{/if}
