<script lang="ts">
import {
  createAnalyticsTransitions,
  getAnalyticsContext,
} from '@happyvertical/smrt-ui/analytics';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { PreviewApprovalView } from './delivery-types.js';
import { fieldEnumLabel } from './field-labels.js';
import { M } from './i18n.js';

export interface Props {
  /** Preview item awaiting approval decision. */
  preview: PreviewApprovalView;
  /** Disables approval buttons during processing. */
  busy?: boolean;
  /** Invoked when the user approves or rejects the preview. */
  ondecide?: (approved: boolean) => void | Promise<void>;
}

let { preview, busy = false, ondecide }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const analytics = getAnalyticsContext();
const observe = createAnalyticsTransitions(analytics);
$effect(() =>
  observe([preview], 'pending', {
    approved: 'project_preview_approved',
    rejected: 'project_preview_rejected',
  }),
);
</script>

<section class="smrt-preview-approval-panel__root" data-smrt-component="PreviewApprovalPanel">
  <div>
    <span>{t(M['projects.preview.label'], { id: preview.previewId })}</span>
    <strong>{fieldEnumLabel(t, 'previewStatus', preview.status)}</strong>
  </div>
  {#if preview.previewUrl}
    <a onclick={() => analytics("project_preview_opened")} href={preview.previewUrl} target="_blank" rel="noopener noreferrer">
      {t(M['projects.preview.open'])}
    </a>
  {/if}
  {#if preview.status === 'pending'}
    <footer>
      <Button
        variant="secondary"
        disabled={busy}
        onclick={() => ondecide?.(false)}
      >
        {t(M['projects.preview.reject'])}
      </Button>
      <Button disabled={busy} onclick={() => ondecide?.(true)}>
        {t(M['projects.preview.approve'])}
      </Button>
    </footer>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-preview-approval-panel__root {
    display: grid;
    gap: var(--smrt-spacing-4);
    padding: var(--smrt-spacing-4) 0;
  }
  .smrt-preview-approval-panel__root > div {
    display: flex;
    justify-content: space-between;
  }
  .smrt-preview-approval-panel__root footer {
    display: flex;
    gap: var(--smrt-spacing-3);
    justify-content: flex-end;
  }
}

@layer smrt.theme {
  .smrt-preview-approval-panel__root {
    border-block: var(--smrt-hairline);
  }
  .smrt-preview-approval-panel__root a {
    color: var(--smrt-color-primary);
    font-weight: 600;
  }
}

</style>
