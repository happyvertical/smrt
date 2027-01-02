<script lang="ts">
import { tryGetThemeContext } from '@happyvertical/smrt-ui/themes';

interface Props {
  /** Address of the preview-only document. */
  src: string;
  /** Accessible name of the frame. */
  title: string;
}

let { src, title }: Props = $props();

// A separate component so this reads the theme of the provider it renders in.
const theme = tryGetThemeContext();

// The framed document reads saved appearance when it loads, so it is replaced
// when the host's appearance changes. Replacing the element (rather than
// changing `src`) also keeps the frame out of the joint session history.
const frameKey = $derived(
  JSON.stringify([
    src,
    theme?.state.preset,
    theme?.state.colorScheme,
    theme?.state.palette,
    theme?.state.config.density,
  ]),
);
</script>

<div class="smrt-playground-host__frame" data-smrt-part="panel">
  {#key frameKey}
    <!-- 375 x 667: a common phone viewport, in CSS pixels. -->
    <iframe {src} {title} width="375" height="667" data-testid="playground-preview-frame"></iframe>
  {/key}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  /* The outline sits outside the box so the frame's viewport stays 375 px. */
  .smrt-playground-host__frame {
    width: fit-content;
    margin-inline: auto;
  }
  iframe {
    display: block;
  }
}
@layer smrt.theme {
  iframe {
    border: 0;
  }
  .smrt-playground-host__frame {
    outline: var(--smrt-hairline-strong);
  }
}
</style>
