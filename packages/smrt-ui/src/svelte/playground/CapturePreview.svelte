<script lang="ts">
import { P } from '../../i18n/strings.playground.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import CameraCapture from '../../components/forms/CameraCapture.svelte';
import SignaturePad from '../../components/forms/SignaturePad.svelte';
import Switch from '../../components/forms/Switch.svelte';
import Button from '../../components/ui/Button.svelte';

let cameraOn = $state(false);
let stylusOnly = $state(false);
let postedEntries = $state.raw<[string, FormDataEntryValue][] | null>(null);
const posted = $derived(
  postedEntries
    ?.map(([key, value]) =>
      value instanceof File
        ? `${key}: ${value.name || t(P['ui.playground.empty_file'])} ${value.size} B`
        : `${key}: ${value}`,
    )
    .join(' · '),
);

function describeSubmission(
  event: SubmitEvent & { currentTarget: HTMLFormElement },
) {
  // The preview stays on the page; a real form would post natively.
  event.preventDefault();
  postedEntries = [...new FormData(event.currentTarget).entries()];
}
</script>

<div class="smrt-capture-preview__root" data-smrt-component="CapturePreview">
  <header>
    <p class="smrt-capture-preview__eyebrow" data-smrt-part="label">{t(P['ui.playground.native_form_capture'])}</p>
    <h4>{t(P['ui.playground.camera_and_signature'])}</h4>
    <p>{t(P['ui.playground.both_controls_post_their_file_through_a_plain_multipart_form_no_hidden_input_is_wired_by_the_page'])}</p>
  </header>
  <form method="POST" enctype="multipart/form-data" onsubmit={describeSubmission}>
    <section>
      <Switch name="camera-on" label={t(P['ui.playground.camera_on'])} bind:checked={cameraOn} interaction={false} />
      <CameraCapture name="photo" disabled={!cameraOn} />
    </section>
    <section>
      <Switch name="stylus-only" label={t(P['ui.playground.stylus_only'])} bind:checked={stylusOnly} interaction={false} />
      <SignaturePad name="signature" {stylusOnly} />
    </section>
    <Button type="submit">{t(P['ui.playground.submit'])}</Button>
    <p class="smrt-capture-preview__posted" data-smrt-part="status" role="status">{posted ?? t(P['ui.playground.submit_the_form_to_list_what_a_native_multipart_post_would_send'])}</p>
  </form>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-capture-preview__root {
    display: grid;
    gap: var(--smrt-spacing-5);
  }
  header {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  h4, p {
    margin: 0;
  }
  form {
    display: grid;
    gap: var(--smrt-spacing-6);
  }
  section {
    display: grid;
    gap: var(--smrt-spacing-3);
    min-width: 0;
  }
}

@layer smrt.theme {
  .smrt-capture-preview__root {
    color: var(--smrt-color-on-surface);
  }
  h4 {
    font: var(--smrt-typography-headline-small-font);
  }
  header p:not(.smrt-capture-preview__eyebrow), .smrt-capture-preview__posted {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-capture-preview__eyebrow {
    color: var(--smrt-color-primary);
    font: var(--smrt-typography-label-small-font);
    letter-spacing: .1em;
    text-transform: uppercase;
  }
}

</style>
