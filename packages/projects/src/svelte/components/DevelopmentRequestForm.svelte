<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../i18n.js';

export interface DevelopmentRequestSubmission {
  type: string;
  title?: string;
  description: string;
  evidence: Array<{ url: string; label?: string }>;
  visibility: 'requester' | 'workspace' | 'public';
  origin: string;
  discussion: string;
}
export interface Props {
  /** Invoked when the user submits the development request form. */
  onsubmit: (request: DevelopmentRequestSubmission) => void | Promise<void>;
  /** Blocks all form controls. */
  disabled?: boolean;
}
let { onsubmit, disabled = false }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
let type = $state('feature');
let title = $state('');
let description = $state('');
let discussion = $state('');
let evidenceUrl = $state('');

function submit(event: SubmitEvent) {
  event.preventDefault();
  if (!description.trim()) return;
  void onsubmit({
    type,
    ...(title.trim() ? { title: title.trim() } : {}),
    description: description.trim(),
    evidence: evidenceUrl.trim() ? [{ url: evidenceUrl.trim() }] : [],
    visibility: 'requester',
    origin: 'managed-app',
    discussion: discussion.trim(),
  });
}
</script>

<!-- raw-primitive-allow: provider-free embeddable request form boundary -->
<form onsubmit={submit} class="smrt-development-request-form__root" data-smrt-component="DevelopmentRequestForm">
  <label>{t(M['projects.development_request.type'])}
    <!-- raw-primitive-allow: package has no provider-free select primitive -->
    <select bind:value={type} disabled={disabled}>
      <option value="feature">{t(M['projects.development_request.feature'])}</option>
      <option value="bug">{t(M['projects.development_request.bug'])}</option>
      <option value="support">{t(M['projects.development_request.support'])}</option>
    </select>
  </label>
  <label>{t(M['projects.development_request.title'])}
    <!-- raw-primitive-allow: reusable embeddable form keeps native controls -->
    <input bind:value={title} maxlength="240" disabled={disabled} />
  </label>
  <label>{t(M['projects.development_request.description'])}
    <!-- raw-primitive-allow: reusable embeddable form keeps native controls -->
    <textarea bind:value={description} required disabled={disabled}></textarea>
  </label>
  <label>{t(M['projects.development_request.evidence_url'])}
    <!-- raw-primitive-allow: URL input has no provider-free primitive -->
    <input type="url" bind:value={evidenceUrl} disabled={disabled} />
  </label>
  <label>{t(M['projects.development_request.discussion'])}
    <!-- raw-primitive-allow: reusable embeddable form keeps native controls -->
    <textarea bind:value={discussion} disabled={disabled}></textarea>
  </label>
  <!-- raw-primitive-allow: submit button is required in provider-free package surface -->
  <button type="submit" disabled={disabled || !description.trim()}>{t(M['projects.development_request.submit'])}</button>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-development-request-form__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  label {
    display: grid;
    gap: var(--smrt-spacing-1);
  }
  input, select, textarea {
    padding: var(--smrt-spacing-2);
  }
  textarea {
    min-height: 6rem;
  }
  button {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
  }
}

@layer smrt.theme {
  label {
    color: var(--smrt-color-on-surface);
  }
  input, select, textarea {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  button {
    border: 0;
    border-radius: var(--smrt-radius-medium);
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
}

</style>
