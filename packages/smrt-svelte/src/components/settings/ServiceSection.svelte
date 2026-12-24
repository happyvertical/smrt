<!--
  ServiceSection: one titled card of a service's settings panel. Shared by the
  panels of the services that run on the owner's computer.
-->
<script lang="ts">
import { Card } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';

let {
  part,
  id,
  title,
  children,
}: {
  /** Name of this section, published as `data-smrt-part`. */
  part: string;
  /** Id of the heading that names the section. */
  id?: string;
  /** Heading; without one the section is an unnamed card. */
  title?: string;
  /** The section's content. */
  children: Snippet;
} = $props();
</script>

<section
  class="smrt-service-section__root"
  data-smrt-component="ServiceSection"
  data-smrt-part={part}
  aria-labelledby={title ? id : undefined}
>
  <Card>
    <div class="smrt-service-section__body">
      {#if title}<h2 {id} class="smrt-service-section__title">{title}</h2>{/if}
      {@render children()}
    </div>
  </Card>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-service-section__body {
    display: grid;
    gap: var(--smrt-spacing-md);
    justify-items: start;
  }
  .smrt-service-section__body > :global(*) {
    margin: 0;
    max-inline-size: 100%;
  }
  .smrt-service-section__body :global(form) {
    display: grid;
    gap: var(--smrt-spacing-md);
    justify-items: start;
    inline-size: 100%;
  }
  .smrt-service-section__body :global(form > .smrt-form-group__root) {
    inline-size: 100%;
  }
}

@layer smrt.theme {
  .smrt-service-section__title {
    font-size: var(--smrt-typography-title-medium-size);
  }
}
</style>
