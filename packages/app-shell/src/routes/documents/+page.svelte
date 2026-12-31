<script lang="ts">
import {
  LocalIntakeList,
  type LocalIntakeTextKey,
} from '@happyvertical/smrt-ingestion/svelte';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { DOCUMENTS_API_BASE, documentHref } from '#lib/ui/documents.js';
import { goto, invalidateAll } from '$app/navigation';
import { M as ShellM } from '../../i18n/messages.js';

// The owner's documents (#6711). The page itself is smrt-ingestion's, shared
// with the cookbook host; the shell gives it its wording and its addresses.
const shellT = useShellI18n().t;
const text = (
  key: LocalIntakeTextKey,
  vars?: Record<string, string | number>,
) => shellT(ShellM[`app_shell.documents.${key}`], vars);
</script>

<LocalIntakeList
  {text}
  base={DOCUMENTS_API_BASE}
  {documentHref}
  onadded={async (href) => {
    // A kept document changes the attention count, so the layout reads again.
    await invalidateAll().catch(() => undefined);
    await goto(href);
  }}
/>
