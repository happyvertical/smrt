<script lang="ts">
import { M } from '../lib/i18n/cookbook.js';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { PageProps } from './$types';
import { EmptyState } from '@happyvertical/smrt-ui/layout';

let { data }: PageProps = $props();
const { t } = useI18n();
</script>
<EmptyState title={t(M['cookbook.fresh.title'])} description={t(M[data.workbookAvailable ? 'cookbook.fresh.workbook_description' : 'cookbook.fresh.description'])} />
