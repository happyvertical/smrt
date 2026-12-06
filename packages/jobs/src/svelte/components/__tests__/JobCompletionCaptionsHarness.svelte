<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import JobDashboard from '../JobDashboard.svelte';
import JobDetail from '../JobDetail.svelte';
import type { JobData, JobStats } from '../types.js';

const {
  store,
  stats,
  job,
}: { store: I18nStore; stats: JobStats; job: JobData } = $props();
setI18nContext(untrack(() => store));
</script>

<JobDashboard {stats} />
<JobDetail {job} />
