<script lang="ts">
import {
  LocalIntakeDocument,
  type LocalIntakeTextKey,
} from '@happyvertical/smrt-ingestion/svelte';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { DOCUMENTS_API_BASE, documentShareUrl } from '#lib/ui/documents.js';
import { invalidateAll } from '$app/navigation';
import { M as ShellM } from '../../../i18n/messages.js';
import type { PageProps } from './$types';

// One document (#6711). The page itself is smrt-ingestion's, shared with the
// cookbook host; the shell gives it its wording and its addresses.
let { data }: PageProps = $props();
const shellT = useShellI18n().t;
const text = (
  key: LocalIntakeTextKey,
  vars?: Record<string, string | number>,
) => shellT(ShellM[`app_shell.documents.${key}`], vars);

/** The owner lets AI read this document, or stops it. */
async function share(on: boolean) {
  const response = await fetch(documentShareUrl(data.id), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ on }),
  });
  if (!response.ok) throw new Error('not saved');
  await invalidateAll();
}
</script>

<LocalIntakeDocument
  itemId={data.id}
  {text}
  base={DOCUMENTS_API_BASE}
  backHref="/documents"
  shared={data.shared}
  onshare={share}
  onchanged={invalidateAll}
/>
