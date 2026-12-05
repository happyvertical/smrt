<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../svelte/strings.js';

const { t } = useI18n();

import { Checkbox } from '@happyvertical/smrt-ui/forms';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import CaptionOverlay from '../../../svelte/components/assistant/captions/CaptionOverlay.svelte';
import HeardCaptions from '../../../svelte/components/assistant/captions/HeardCaptions.svelte';
import SpokenCaptions from '../../../svelte/components/assistant/captions/SpokenCaptions.svelte';

let ready = $state(false);
onMount(() => {
  ready = true;
});
let heard = $state(true);
let spoken = $state(true);
let third = $state(false);
let mounted = $state(true);
let words = $state('A short interim phrase.');
</script>

<svelte:head><title>{t(L['chat.page.caption_overlay_layout_fixture'])}</title></svelte:head>

<Checkbox disabled={!ready} bind:checked={heard} label={t(L['chat.page.heard_enabled'])} />
<Checkbox disabled={!ready} bind:checked={spoken} label={t(L['chat.page.spoken_enabled'])} />
<Checkbox disabled={!ready} bind:checked={third} label={t(L['chat.page.third_caption'])} />
<Checkbox disabled={!ready} bind:checked={mounted} label={t(L['chat.page.overlay_mounted'])} />
<Button disabled={!ready} onclick={() => words = 'Short captions.'}>{t(L['chat.page.short_captions'])}</Button>
<Button disabled={!ready} onclick={() => words = 'A growing interim phrase. '.repeat(12)}>{t(L['chat.page.grow_captions'])}</Button>
<Button disabled={!ready} onclick={() => words = 'A tall caption phrase. '.repeat(150)}>{t(L['chat.page.tall_captions'])}</Button>
{#if mounted}
  <CaptionOverlay>
    <HeardCaptions enabled={heard} interim={words} placement="bottom" />
    <SpokenCaptions enabled={spoken} interim="Assistant playback words." placement="bottom" />
    {#if third}
      <HeardCaptions enabled interim="Another speaker." speakerLabel={t(L['chat.preview.caption_guest_attribution'])} placement="bottom" />
    {/if}
  </CaptionOverlay>
{/if}
