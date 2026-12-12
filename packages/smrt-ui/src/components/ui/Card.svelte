<script lang="ts">
import type { Snippet } from 'svelte';
import type { HTMLAnchorAttributes, HTMLAttributes } from 'svelte/elements';
import type { CardPadding, CardVariant } from '../../types-generic';

type Root =
  | (Omit<HTMLAttributes<HTMLDivElement>, 'children'> & { as?: 'div' })
  | (Omit<HTMLAttributes<HTMLElement>, 'children'> & {
      as: 'article' | 'section' | 'li';
    })
  | (Omit<HTMLAnchorAttributes, 'children'> & { as: 'a' });

type Props = Root & {
  /** Visual variant affecting borders and shadows. */
  variant?: CardVariant;
  /** Interior padding size for the card content. */
  padding?: CardPadding;
  /** Adds hover effects including elevation and lift. */
  hoverable?: boolean;
  /** The main card content. */
  children?: Snippet;
  /** Optional header content displayed at the top. */
  header?: Snippet;
  /** Optional footer content displayed at the bottom. */
  footer?: Snippet;
};

const {
  as,
  class: className,
  variant = 'default',
  padding = 'md',
  hoverable = false,
  children,
  header,
  footer,
  ...rest
}: Props = $props();
</script>

<svelte:element
  this={as ?? 'div'}
  class={['smrt-card__root', `smrt-card__${variant}`, `smrt-card__padding-${padding}`, className]}
  class:smrt-card__hoverable={hoverable}
  {...rest} data-smrt-component="Card"
>
  {#if header}
    <div class="smrt-card__header" data-smrt-part="header">
      {@render header()}
    </div>
  {/if}

  <div class="smrt-card__content" data-smrt-part="body">
    {@render children?.()}
  </div>

  {#if footer}
    <div class="smrt-card__footer" data-smrt-part="footer">
      {@render footer()}
    </div>
  {/if}
</svelte:element>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-card__padding-none .smrt-card__content {
    padding: var(--smrt-spacing-0);
  }
  .smrt-card__padding-sm .smrt-card__content {
    padding: var(--smrt-spacing-4);
  }
  .smrt-card__padding-md .smrt-card__content {
    padding: var(--smrt-spacing-6);
  }
  .smrt-card__padding-lg .smrt-card__content {
    padding: var(--smrt-spacing-8);
  }
  .smrt-card__header {
    padding: var(--smrt-spacing-6);
  }
  .smrt-card__padding-sm .smrt-card__header {
    padding: var(--smrt-spacing-4);
  }
  .smrt-card__padding-lg .smrt-card__header {
    padding: var(--smrt-spacing-8);
  }
  .smrt-card__footer {
    padding: var(--smrt-spacing-6);
  }
  .smrt-card__padding-sm .smrt-card__footer {
    padding: var(--smrt-spacing-4);
  }
  .smrt-card__padding-lg .smrt-card__footer {
    padding: var(--smrt-spacing-8);
  }
}
@layer smrt.theme {
  /*
   * Themeable look (app-level custom properties; defaults keep the stock look):
   *   --smrt-card-border      edge of default and elevated cards
   *   --smrt-card-background  card fill
   *   --smrt-card-shadow      shadow of default cards (elevated keeps its elevation)
   *   --smrt-card-divider     rule between the header/footer and the content
   * The `outlined` variant always draws its outline.
   */
  .smrt-card__root {
    background: var(--smrt-card-background, var(--smrt-surface-panel));
    border-radius: var(--smrt-radius-medium);
    transition: all var(--smrt-duration-short2) var(--smrt-easing-standard);
  }
  .smrt-card__default {
    border: var(--smrt-card-border, var(--smrt-hairline));
    box-shadow: var(--smrt-card-shadow, var(--smrt-inset-highlight));
  }
  .smrt-card__outlined {
    border: var(--smrt-hairline-strong);
    box-shadow: var(--smrt-inset-highlight);
  }
  .smrt-card__elevated {
    border: var(--smrt-card-border, var(--smrt-hairline));
    box-shadow: var(--smrt-inset-highlight), var(--smrt-elevation-2);
  }
  .smrt-card__hoverable:hover {
    box-shadow: var(--smrt-inset-highlight), var(--smrt-elevation-3);
    transform: translateY(-2px);
  }
  .smrt-card__header {
    border-bottom: var(--smrt-card-divider, var(--smrt-hairline));
  }
  .smrt-card__footer {
    border-top: var(--smrt-card-divider, var(--smrt-hairline));
    background: var(--smrt-surface-sunken);
    border-bottom-left-radius: var(--smrt-radius-medium);
    border-bottom-right-radius: var(--smrt-radius-medium);
  }
}
</style>
