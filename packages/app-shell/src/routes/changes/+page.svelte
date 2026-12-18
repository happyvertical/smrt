<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import ChangesReview from '#lib/components/ChangesReview.svelte';
import { M } from '../../i18n/messages.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
</script>

<svelte:head><title>{t(M['app_shell.page.changes_waiting'])}</title></svelte:head>

<ChangesReview initial={data.changes ?? null} />
