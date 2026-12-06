<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

import { Checkbox } from '@happyvertical/smrt-ui/forms';
import AttachmentPanel from '../components/AttachmentPanel.svelte';
import { assetAttachmentMockAttachments } from '../playground.js';
import { L } from '../strings.js';

let canUpload = $state(true);
let description = $state('Supporting document for review');
let message = $state('');
function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
  event.preventDefault();
  const data = new FormData(event.currentTarget, event.submitter);
  description = String(data.get('description') ?? '');
  message =
    L[
      'assets.ui.simulated_server_rejection_your_description_and_request_identity_are_retained_this_preview_does_not_upload_fil'
    ];
}
</script>
<div class="smrt-attachment-panel-preview__root" data-smrt-component="AttachmentPanelPreview">
  <Checkbox label={t(L["assets.ui.may_upload_attachments"])} bind:checked={canUpload} />
  <AttachmentPanel attachments={assetAttachmentMockAttachments}
    upload={{ action: '', canUpload, description, message: t(message), help: t(L["assets.ui.preview_accepts_a_local_file_but_never_sends_it"]), hiddenFields: [{ name: 'requestId', value: 'preview-request-retained' }], onsubmit: submit }} />
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-attachment-panel-preview__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
}

@layer smrt.theme {
}

</style>
