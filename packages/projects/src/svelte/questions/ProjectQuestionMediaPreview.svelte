<!--
  ProjectQuestionMediaPreview: an image or 3D choice. The record holds only an
  asset reference; the URL comes from the host's resolver and is checked here.
-->
<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { useProjectQuestionsHost } from './host.js';
import ProjectQuestionModelPreview from './ProjectQuestionModelPreview.svelte';
import { safeQuestionMediaUrl } from './safe-url.js';
import { Q } from './strings.js';
import type {
  ProjectQuestionMedia,
  ProjectQuestionRecord,
  ProjectQuestionsHost,
} from './types.js';

export interface Props {
  /** The stored asset reference to preview. */
  media: ProjectQuestionMedia;
  /** The question it belongs to, passed to the resolver. */
  question: ProjectQuestionRecord;
  /** Overrides the context set by `setProjectQuestionsHost`. */
  host?: ProjectQuestionsHost;
}

const { media, question, host: hostProp }: Props = $props();
const { t } = useI18n();
const resolveHost = useProjectQuestionsHost(() => hostProp);

const title = $derived(media.label || media.fileName || kindLabel());
// `loading` until the resolver settles; `failed` shows the fallback.
let preview = $state<{ url: string | null; loading: boolean; failed: boolean }>(
  { url: null, loading: true, failed: false },
);

function kindLabel(): string {
  return t(
    media.kind === 'model'
      ? Q['projects.questions.media_model']
      : Q['projects.questions.media_image'],
  );
}

$effect(() => {
  const resolve = resolveHost()?.resolveMediaUrl;
  const reference = media;
  const subject = question;
  let current = true;
  preview = { url: null, loading: true, failed: false };
  Promise.resolve()
    .then(() => resolve?.(reference, subject))
    .then(
      (value) => {
        if (!current) return;
        const url = safeQuestionMediaUrl(value);
        preview = { url, loading: false, failed: !url };
      },
      () => {
        if (current) preview = { url: null, loading: false, failed: true };
      },
    );
  return () => {
    current = false;
  };
});

function fail() {
  preview = { ...preview, failed: true };
}
</script>

<figure class="smrt-project-question-media__root" data-smrt-component="ProjectQuestionMediaPreview" data-media-kind={media.kind}>
  {#if preview.loading}
    <p role="status">{t(Q['projects.questions.media_loading'])}</p>
  {:else if preview.failed || !preview.url}
    <p role="status" data-media-fallback>
      {t(Q['projects.questions.media_unavailable'])}
    </p>
  {:else if media.kind === 'image'}
    <img src={preview.url} alt={title} loading="lazy" onerror={fail} />
  {:else if media.kind === 'model'}
    {#key preview.url}
      <ProjectQuestionModelPreview src={preview.url} label={title} onfail={fail} />
    {/key}
  {/if}
  <figcaption>
    <span>{kindLabel()}</span>
    <span>{title}</span>
    {#if preview.url}
      <a href={preview.url} target="_blank" rel="noopener noreferrer">
        {t(Q['projects.questions.media_open'])}
      </a>
    {/if}
  </figcaption>
</figure>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-question-media__root {
    display: grid;
    gap: var(--smrt-spacing-2);
    margin: 0;
    padding: var(--smrt-spacing-3);
    min-width: 0;
  }
  p {
    margin: 0;
  }
  img {
    max-width: 100%;
    max-height: 17.5rem;
    object-fit: contain;
  }
  figcaption {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    overflow-wrap: anywhere;
  }
}
@layer smrt.theme {
  .smrt-project-question-media__root {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
  figcaption, p {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
