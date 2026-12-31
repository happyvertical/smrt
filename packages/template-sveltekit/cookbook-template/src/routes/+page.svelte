<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import { M } from '../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
const description = $derived(
  !data.workbookAvailable
    ? 'cookbook.fresh.description'
    : data.assistantIntroduction?.configured &&
        !data.assistantIntroduction.textOnly
      ? 'cookbook.fresh.workbook_description'
      : 'cookbook.fresh.answers_only_description',
);
</script>
<EmptyState
  title={t(M['cookbook.fresh.title'])}
  description={t(M[description])}
  actionLabel={data.onboarding ? t(M['cookbook.fresh.set_up']) : undefined}
  actionHref="/onboarding?restart=1"
/>
