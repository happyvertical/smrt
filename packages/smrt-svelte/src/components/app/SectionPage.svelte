<script lang="ts">
/**
 * Standard padded content container paired with {@link SectionBar}: provides
 * uniform vertical rhythm, horizontal breathing room, and optional max-width
 * constraints for pages inside `#smrt-admin-shell-main`.
 */
import type { Snippet } from 'svelte';
import type { HTMLAttributes } from 'svelte/elements';
import type { SectionPageMaxWidth } from './section-bar.js';

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Optional width constraint (`'full'` by default). */
  maxWidth?: SectionPageMaxWidth;
  /** Padding preset (`'default'` adds `1.25rem 1.5rem`; `'none'` omits padding). */
  padding?: 'default' | 'none';
  children: Snippet;
}

let {
  maxWidth = 'full',
  padding = 'default',
  class: className = '',
  children,
  ...rest
}: Props = $props();
</script>

<div
  {...rest}
  class={`smrt-section-page__root${className ? ` ${className}` : ''}`}
  data-max-width={maxWidth}
  data-padding={padding}
  data-smrt-component="SectionPage"
>
  {@render children()}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-section-page__root {
    box-sizing: border-box;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--smrt-spacing-5);
    align-content: start;
    min-inline-size: 0;
    inline-size: 100%;
  }
  .smrt-section-page__root[data-padding='default'] {
    padding: var(--smrt-spacing-5) var(--smrt-spacing-6);
  }
  .smrt-section-page__root[data-max-width='narrow'] {
    max-inline-size: 48rem;
  }
  .smrt-section-page__root[data-max-width='medium'] {
    max-inline-size: 64rem;
  }
  .smrt-section-page__root[data-max-width='wide'] {
    max-inline-size: 80rem;
  }
  @media (max-width: 48rem) {
    .smrt-section-page__root[data-padding='default'] {
      padding: var(--smrt-spacing-4);
      gap: var(--smrt-spacing-4);
    }
  }
}

@layer smrt.theme {
  .smrt-section-page__root {
    color: var(--smrt-color-on-surface);
  }
}
</style>
