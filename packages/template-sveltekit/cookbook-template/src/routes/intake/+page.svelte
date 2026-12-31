<script lang="ts">
  import { LocalIntakeList, type LocalIntakeTextKey } from '@happyvertical/smrt-ingestion/svelte';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { goto, invalidateAll } from '$app/navigation';
  import { M } from '../../lib/i18n/cookbook.js';

  // The owner's documents. The page itself is shared with the App Shell
  // (smrt-ingestion); this app gives it its wording and its addresses.
  const { t } = useI18n();
  const text = (key: LocalIntakeTextKey, vars?: Record<string, string | number>) =>
    t(M[`cookbook.intake.${key}`], vars);
</script>

<LocalIntakeList
  {text}
  documentHref={(id) => `/intake/${encodeURIComponent(id)}`}
  onadded={async (href) => {
    // A kept document changes the nav count, so the layout reads again.
    await invalidateAll().catch(() => undefined);
    await goto(href);
  }}
/>
