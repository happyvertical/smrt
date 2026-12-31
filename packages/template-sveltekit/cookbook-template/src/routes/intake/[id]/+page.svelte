<script lang="ts">
  import { LocalIntakeDocument, type LocalIntakeTextKey } from '@happyvertical/smrt-ingestion/svelte';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { deserialize } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { M } from '../../../lib/i18n/cookbook.js';
  import type { PageProps } from './$types';

  // One document. The page itself is shared with the App Shell
  // (smrt-ingestion); this app gives it its wording and its addresses.
  let { data }: PageProps = $props();
  const { t } = useI18n();
  const text = (key: LocalIntakeTextKey, vars?: Record<string, string | number>) =>
    t(M[`cookbook.intake.${key}`], vars);

  /** The owner lets online AI read this document, or stops it (the `share` action). */
  async function share(on: boolean) {
    const body = new FormData();
    body.set('on', String(on));
    const response = await fetch('?/share', {
      method: 'POST',
      body,
      headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
    });
    if (deserialize(await response.text()).type !== 'success') throw new Error('not saved');
    await invalidateAll();
  }
</script>

<LocalIntakeDocument
  itemId={data.id}
  {text}
  backHref="/intake"
  shared={data.shared}
  onshare={share}
  onchanged={invalidateAll}
/>
