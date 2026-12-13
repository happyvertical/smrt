<script lang="ts">
import type { ManualChapter as ManualChapterData } from '../types.js';

let { chapter }: { chapter: ManualChapterData } = $props();
</script>

<article data-smrt-component="ManualChapter">
  <h1>{chapter.title}</h1>
  {#each chapter.sections as section (section.id)}
    <div id={section.id}>
      {#if section.level !== null}
        <svelte:element this={`h${section.level}`}>{section.heading}</svelte:element>
      {/if}
      <!-- The package's Markdown renderer escapes raw HTML and validates links. -->
      <!-- biome-ignore lint/security/noDangerouslySetInnerHtml: only render a parsed manual section -->
      {@html section.html}
    </div>
  {/each}
</article>
