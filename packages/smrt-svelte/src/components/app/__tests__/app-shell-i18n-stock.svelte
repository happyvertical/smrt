<script lang="ts">
import { Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';

const { t } = useI18n();
</script>
<EmptyState title={t('app.home.empty')} />
<Input aria-label={t('app.search.label')} placeholder={t('app.search.label')} />
