<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { ManualChapterSummary } from '../types.js';
import { L } from './strings.js';

const { t } = useI18n();

let {
  chapters,
  currentChapterId,
  label,
}: {
  chapters: readonly ManualChapterSummary[];
  currentChapterId?: string;
  label?: string;
} = $props();
</script>

<nav data-smrt-component="ManualNavigation" aria-label={label ?? t(L['manual.navigation.chapters'])}>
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
