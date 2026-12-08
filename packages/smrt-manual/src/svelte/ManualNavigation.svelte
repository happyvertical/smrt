<script lang="ts">
import type { ManualChapterSummary } from '../types.js';

let {
  chapters,
  currentChapterId,
  label = 'Manual chapters',
}: {
  chapters: readonly ManualChapterSummary[];
  currentChapterId?: string;
  label?: string;
} = $props();
</script>

<nav data-smrt-component="ManualNavigation" aria-label={label}>
  <ul>
    {#each chapters as chapter (chapter.id)}
      <li>
        <a href={chapter.url} aria-current={chapter.id === currentChapterId ? 'page' : undefined}>
          {chapter.title}
        </a>
      </li>
    {/each}
  </ul>
</nav>
