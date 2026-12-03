<script lang="ts">
import { M } from '../lib/i18n/cookbook.js';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';

const { t } = useI18n();
</script>
<EmptyState title={t(M['cookbook.fresh.title'])} description={t(M['cookbook.fresh.description'])} />
