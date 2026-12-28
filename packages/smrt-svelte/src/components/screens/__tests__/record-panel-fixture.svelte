<script lang="ts">
import type { RecipeScreensSource, ScreenRecord } from '../types.js';

/** A recipe's record panel: says when it has changed the record. */
let {
  record,
  source,
  onchanged,
}: {
  record: ScreenRecord;
  source: RecipeScreensSource;
  onchanged: () => Promise<void>;
} = $props();
let answer = $state('');

async function change() {
  const tell = onchanged;
  await source.action?.(String(record.id), 'change');
  await tell();
}
</script>

<div data-testid="panel">
  <output>{record.title}</output>
  <button
    type="button"
    onclick={() =>
      change().then(
        () => { answer = 'page refreshed'; },
        () => { answer = 'page failed'; },
      )}>Change it</button
  >
  <p>{answer}</p>
</div>
