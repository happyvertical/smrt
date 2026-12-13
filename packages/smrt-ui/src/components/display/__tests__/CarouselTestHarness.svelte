<script lang="ts">
import Carousel from '../Carousel.svelte';
import type { CarouselLabels } from '../types.js';

export interface SlideItem {
  id: string;
  title: string;
  caption?: string;
}

export interface Props {
  items: readonly (SlideItem | undefined)[];
  index?: number;
  loop?: boolean;
  label?: string;
  showCounter?: boolean;
  showThumbnails?: boolean;
  useChildren?: boolean;
  useCustomThumbnails?: boolean;
  useCustomEmpty?: boolean;
  includeInputInSlide?: boolean;
  onchange?: (index: number, item: SlideItem | undefined) => void;
  labels?: Partial<CarouselLabels>;
}

let {
  items,
  index = $bindable(0),
  loop = false,
  label,
  showCounter = true,
  showThumbnails,
  useChildren = false,
  useCustomThumbnails = false,
  useCustomEmpty = false,
  includeInputInSlide = false,
  onchange,
  labels,
}: Props = $props();
</script>

{#if useChildren}
  <Carousel
    {items}
    bind:index
    {loop}
    {label}
    {showCounter}
    {showThumbnails}
    {onchange}
    {labels}
  >
    {#snippet children(item, i)}
      <article data-testid="slide-content" data-slide-id={item?.id ?? 'undefined'}>
        <h3>{item?.title ?? 'Undefined item'}</h3>
        <span data-testid="slide-index">{i}</span>
      </article>
    {/snippet}
  </Carousel>
{:else if useCustomThumbnails}
  <Carousel
    {items}
    bind:index
    {loop}
    {label}
    {showCounter}
    {showThumbnails}
    {onchange}
    {labels}
  >
    {#snippet slide(item, i)}
      <article data-testid="slide-content" data-slide-id={item?.id ?? 'undefined'}>
        <h3>{item?.title ?? 'Undefined item'}</h3>
        <span data-testid="slide-index">{i}</span>
      </article>
    {/snippet}
    {#snippet thumbnail(item, i, active)}
      <span data-testid="thumb-{i}" data-active={active ? 'true' : 'false'}>
        {item?.title ?? 'Undefined item'}
      </span>
    {/snippet}
  </Carousel>
{:else if useCustomEmpty}
  <Carousel
    {items}
    bind:index
    {loop}
    {label}
    {showCounter}
    {showThumbnails}
    {onchange}
    {labels}
  >
    {#snippet slide(item)}
      <p>{item?.title ?? 'Undefined item'}</p>
    {/snippet}
    {#snippet empty()}
      <p data-testid="custom-empty">Nothing here yet</p>
    {/snippet}
  </Carousel>
{:else}
  <Carousel
    {items}
    bind:index
    {loop}
    {label}
    {showCounter}
    {showThumbnails}
    {onchange}
    {labels}
  >
    {#snippet slide(item, i)}
      <article data-testid="slide-content" data-slide-id={item?.id ?? 'undefined'}>
        <h3>{item?.title ?? 'Undefined item'}</h3>
        {#if item?.caption}
          <p>{item.caption}</p>
        {/if}
        <span data-testid="slide-index">{i}</span>
        {#if includeInputInSlide}
          <input type="text" aria-label="Slide note" />
        {/if}
      </article>
    {/snippet}
  </Carousel>
{/if}

<output data-testid="bound-index">{index}</output>
