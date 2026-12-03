<script lang="ts">
import { untrack } from 'svelte';
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import Planner from '../src/lib/planner/Planner.svelte';
import type { PlannerHandle } from '../src/lib/planner/types.ts';
let { store, onready }: { store: I18nStore; onready?: (handle: PlannerHandle) => void } = $props();
setI18nContext(untrack(() => store));
</script>

<Planner persistence="host" tabs={['specs', 'theme']} {onready} />
