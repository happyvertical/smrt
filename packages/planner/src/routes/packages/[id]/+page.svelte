<script lang="ts">
import { M } from '../../../lib/i18n/strings.js';
import { usePlannerI18n } from '../../../lib/i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import PackagePage from '$lib/components/PackagePage.svelte';
import { humanize } from '$lib/data/format.ts';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>{humanize(data.id)} {i18n.t(M["planner.copy.smrt_planner_347cc7"])}</title>
</svelte:head>

<PackagePage id={data.id} />
