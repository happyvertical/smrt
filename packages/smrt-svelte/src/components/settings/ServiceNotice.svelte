<!--
  ServiceNotice: a standing remark in a service's settings panel. Unlike an
  Alert it is not announced: it describes a state, not something that happened.
-->
<script lang="ts">
import type { Snippet } from 'svelte';

let {
  part,
  warning = false,
  children,
}: {
  /** Name of this remark, published as `data-smrt-part`. */
  part?: string;
  /** Mark it as something the owner should look at. */
  warning?: boolean;
  /** The remark. */
  children: Snippet;
} = $props();
</script>

<p
  class="smrt-service-notice__root"
  class:smrt-service-notice__warning={warning}
  data-smrt-component="ServiceNotice"
  data-smrt-part={part}
>
  {@render children()}
</p>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-service-notice__root {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .smrt-service-notice__warning {
    padding: var(--smrt-spacing-sm) var(--smrt-spacing-md);
  }
}

@layer smrt.theme {
  .smrt-service-notice__root {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-service-notice__warning {
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-warning-container);
    color: var(--smrt-color-on-warning-container);
  }
}
</style>
