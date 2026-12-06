<script lang="ts">
import { L } from '../i18n.remaining.js';
import { useI18n as useUIText } from '../i18n-context.js';

const localeStore = useUIText();
const { t: uiText } = useUIText();

import { Button } from '@happyvertical/smrt-ui/ui';
import {
  type ContentBodyFormat,
  extractBodyImages,
  resolveBodyFormat,
} from '../../body-format';
import { M } from '../i18n.editor.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface Props {
  /** Content body text from which images are extracted. */
  body: string;
  /** Format of the body content for correct image extraction. */
  format?: ContentBodyFormat | null;
  /** Index of the currently selected image within the body. */
  selectedIndex?: number;
  /** Invoked when the user selects an image by index. */
  onSelect?: (index: number) => void;
}

let {
  body,
  format = null,
  selectedIndex = 0,
  onSelect = undefined,
}: Props = $props();

const resolvedFormat = $derived(resolveBodyFormat(format, body));
const images = $derived(extractBodyImages(body || '', resolvedFormat));
const normalizedIndex = $derived(
  images.length === 0
    ? -1
    : Math.min(Math.max(selectedIndex, 0), images.length - 1),
);
const activeImage = $derived(
  normalizedIndex >= 0 ? images[normalizedIndex] : null,
);
const hasMultiple = $derived(images.length > 1);

function cycle(delta: number) {
  if (!hasMultiple) {
    return;
  }

  const nextIndex = (normalizedIndex + delta + images.length) % images.length;
  onSelect?.(nextIndex);
}
</script>

{#if activeImage}
  <div class="smrt-content-image-chooser__root" aria-label={t(M['content.content_image_chooser.body_images'])} data-smrt-component="ContentImageChooser">
    {#if hasMultiple}
      <Button
        variant="ghost"
        size="sm"
        type="button"
        class="chooser-arrow"
        aria-label={t(M['content.content_image_chooser.previous_body_image'])}
        onclick={() => cycle(-1)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
      </Button>
    {/if}

    <Button
      variant="ghost"
      size="sm"
      type="button"
      class="chooser-preview"
      aria-label={t(M['content.content_image_chooser.focus_selected_body_image'])}
      onclick={() => onSelect?.(normalizedIndex)}
    >
      <img src={activeImage.src} alt={activeImage.alt || uiText(L["content.interface.body_image"])} />
      <span>{localeStore.number(normalizedIndex + 1)} / {localeStore.number(images.length)}</span>
    </Button>

    {#if hasMultiple}
      <Button
        variant="ghost"
        size="sm"
        type="button"
        class="chooser-arrow"
        aria-label={t(M['content.content_image_chooser.next_body_image'])}
        onclick={() => cycle(1)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="9 18 15 12 9 6"></polyline>
        </svg>
      </Button>
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-content-image-chooser__root {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.75rem;
  }
  .smrt-content-image-chooser__root :global(.chooser-arrow),
  .smrt-content-image-chooser__root :global(.chooser-preview) {
    cursor: pointer;
  }
  .smrt-content-image-chooser__root :global(.chooser-arrow) {
    width: 2.25rem;
    height: 2.25rem;
    display: grid;
    place-items: center;
    padding: 0;
  }
  .smrt-content-image-chooser__root :global(.chooser-arrow:disabled) {
    cursor: not-allowed;
  }
  .smrt-content-image-chooser__root :global(.chooser-preview) {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.25rem 0.65rem 0.25rem 0.3rem;
  }
  .smrt-content-image-chooser__root :global(.chooser-preview img) {
    width: 2rem;
    height: 2rem;
    object-fit: cover;
  }
}

@layer smrt.theme {
  .smrt-content-image-chooser__root :global(.chooser-arrow),
  .smrt-content-image-chooser__root :global(.chooser-preview) {
    border: var(--smrt-hairline);
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
    border-radius: var(--smrt-radius-full);
  }
  .smrt-content-image-chooser__root :global(.chooser-arrow:disabled) {
    opacity: 0.38;
  }
  .smrt-content-image-chooser__root :global(.chooser-preview) {
    font-size: var(--smrt-typography-label-large-size, 0.82rem);
    font-weight: var(--smrt-typography-weight-bold, 650);
  }
  .smrt-content-image-chooser__root :global(.chooser-preview img) {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container-high);
  }
}

</style>
