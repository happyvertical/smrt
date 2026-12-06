<script lang="ts">
import { useI18n as useUIText } from '../i18n-context.js';
import {
  type ContentInterfaceMessage,
  contentInterfaceMessage,
  contentTokenText,
  renderContentInterfaceMessage,
} from '../interface-text.js';

const localeStore = useUIText();

import { L } from '../i18n.remaining.js';

const { t: uiText } = useUIText();

import { ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { ContentVersionData } from '../../mock-smrt-client';
import { createClient } from '../../mock-smrt-client';
import { normalizeApiBaseUrl } from '../api';
import { M } from '../i18n.tools.js';
import { useI18n } from '../i18n-context.js';

const { t } = useI18n();

export interface Props {
  /** Base URL for content API requests. */
  apiBaseUrl?: string;
  /** ID of the content item to retrieve versions for. */
  contentId: string;
  /** Invoked when the versions list changes. */
  onVersionsChange?: (versions: ContentVersionData[]) => void;
}

let {
  apiBaseUrl = '/api/v1',
  contentId,
  onVersionsChange = undefined,
}: Props = $props();

const client = $derived(createClient(normalizeApiBaseUrl(apiBaseUrl)));
const savedContentId = $derived(
  contentId && contentId !== 'new' ? contentId : null,
);

let versions = $state<ContentVersionData[]>([]);
let busy = $state(false);
let error = $state<string | null>(null);
let notice = $state<string | ContentInterfaceMessage | null>(null);
let loadedContentId = $state<string | null>(null);

$effect(() => {
  if (!savedContentId) {
    loadedContentId = null;
    versions = [];
    busy = false;
    error = null;
    notice = null;
    return;
  }

  if (savedContentId !== loadedContentId) {
    loadedContentId = savedContentId;
    versions = [];
    error = null;
    notice = null;
    void refreshVersions(savedContentId);
  }
});

function formatTimestamp(value: string | null | undefined) {
  if (!value) return uiText(L['content.content_versions_tool.dynamic_1']);
  return localeStore.date(value, {
    timeZone: 'UTC',
  });
}

function getVersionProvenanceCopy(version: ContentVersionData) {
  const metadata = version.metadata || {};

  if (metadata.sourceCorrectionVersionNumber) {
    return uiText(L['content.interface.from_correction'], {
      version: metadata.sourceCorrectionVersionNumber,
    });
  }

  if (metadata.policyKey) {
    return uiText(L['content.interface.from_review'], {
      policy: metadata.policyKey,
    });
  }

  if (version.kind === 'publication') {
    return uiText(L['content.content_versions_tool.dynamic_2']);
  }

  return null;
}

async function refreshVersions(contentIdToLoad = savedContentId) {
  if (!contentIdToLoad) return;

  busy = true;
  error = null;

  try {
    const response = await client.contents.getVersions(contentIdToLoad);
    if (savedContentId !== contentIdToLoad) return;
    versions = response.data;
    onVersionsChange?.(response.data);
  } catch (err) {
    if (savedContentId !== contentIdToLoad) return;
    error =
      (err instanceof Error ? err.message : '') ||
      L['content.content_versions_tool.dynamic_3'];
  } finally {
    if (savedContentId === contentIdToLoad) {
      busy = false;
    }
  }
}

async function createSnapshot() {
  if (!savedContentId) return;

  const contentIdToSnapshot = savedContentId;
  busy = true;
  error = null;
  notice = null;

  try {
    await client.contents.createVersion(contentIdToSnapshot, {
      kind: 'manual',
      summary: 'Manual editorial snapshot',
    });
    if (savedContentId !== contentIdToSnapshot) return;
    notice = L['content.content_versions_tool.dynamic_5'];
    await refreshVersions(contentIdToSnapshot);
  } catch (err) {
    if (savedContentId !== contentIdToSnapshot) return;
    error =
      (err instanceof Error ? err.message : '') ||
      L['content.content_versions_tool.dynamic_6'];
  } finally {
    if (savedContentId === contentIdToSnapshot) {
      busy = false;
    }
  }
}

let pendingRestoreVersion = $state<number | null>(null);

function requestRestoreVersion(versionNumber: number) {
  if (!savedContentId) return;
  pendingRestoreVersion = versionNumber;
}

function cancelRestoreVersion() {
  pendingRestoreVersion = null;
}

function confirmRestoreVersion() {
  const versionNumber = pendingRestoreVersion;
  pendingRestoreVersion = null;
  if (versionNumber !== null) {
    void restoreVersion(versionNumber);
  }
}

async function restoreVersion(versionNumber: number) {
  if (!savedContentId) return;

  const contentIdToRestore = savedContentId;
  busy = true;
  error = null;
  notice = null;

  try {
    await client.contents.restoreVersion(contentIdToRestore, versionNumber);
    if (savedContentId !== contentIdToRestore) return;
    notice = contentInterfaceMessage(L['content.interface.version_restored'], {
      version: versionNumber,
    });
    await refreshVersions(contentIdToRestore);
  } catch (err) {
    if (savedContentId !== contentIdToRestore) return;
    error =
      (err instanceof Error ? err.message : '') ||
      L['content.content_versions_tool.dynamic_7'];
  } finally {
    if (savedContentId === contentIdToRestore) {
      busy = false;
    }
  }
}
</script>

<div class="smrt-content-versions-tool__root" data-smrt-component="ContentVersionsTool">
  <div class="smrt-content-versions-tool__toolbar" data-smrt-part="actions">
    <Button
      variant="secondary"
      type="button"
      disabled={busy || !savedContentId}
      onclick={() => void createSnapshot()}
    >
      {busy ? uiText(L["content.content_versions_tool.dynamic_8"]) : uiText(L["content.content_versions_tool.dynamic_9"])}
    </Button>
  </div>

  {#if error}
    <p class="smrt-content-versions-tool__error" role="alert" aria-live="assertive" data-smrt-part="error">{uiText(error)}</p>
  {/if}

  {#if notice}
    <p class="smrt-content-versions-tool__notice" role="status" aria-live="polite" data-smrt-part="status">{renderContentInterfaceMessage(notice, uiText)}</p>
  {/if}

  {#if !savedContentId}
    <p class="smrt-content-versions-tool__empty" data-smrt-part="empty">{t(M['content.versions_tool.save_to_manage_versions'])}</p>
  {:else if versions.length === 0}
    <p class="smrt-content-versions-tool__empty" data-smrt-part="empty">{t(M['content.versions_tool.no_versions_saved'])}</p>
  {:else}
    <div class="smrt-content-versions-tool__list" data-smrt-part="list">
      {#each versions as version (version.id ?? `version-${version.version ?? 0}`)}
        <div class="smrt-content-versions-tool__card" data-smrt-part="item">
          <div class="smrt-content-versions-tool__header" data-smrt-part="header">
            <strong>{uiText(L["content.content_versions_tool.copy_1"])}{version.version}</strong>
            <span class="smrt-content-versions-tool__pill smrt-content-versions-tool__pill--neutral" data-smrt-part="badge">{contentTokenText(version.kind, uiText)}</span>
          </div>
          <p>{version.summary || uiText(L["content.content_versions_tool.dynamic_10"])}</p>
          {#if getVersionProvenanceCopy(version)}
            <span>{getVersionProvenanceCopy(version)}</span>
          {/if}
          <div class="smrt-content-versions-tool__footer" data-smrt-part="footer">
            <span>{formatTimestamp(version.createdAt)}</span>
            <Button
              variant="secondary"
              type="button"
              disabled={busy || version.version === null || version.version === undefined}
              onclick={() => {
                if (version.version !== null && version.version !== undefined) {
                  requestRestoreVersion(version.version);
                }
              }}
            >
              {uiText(L["content.content_versions_tool.copy_2"])}
            </Button>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

<ConfirmDialog
  open={pendingRestoreVersion !== null}
  title={t(M['content.versions_tool.restore_confirm_title'])}
  message={t(M['content.versions_tool.restore_confirm_message'], {
    version: pendingRestoreVersion ?? '',
  })}
  confirmLabel={t(M['content.versions_tool.restore_confirm_action'])}
  cancelLabel={t(M['content.versions_tool.restore_confirm_cancel'])}
  onconfirm={confirmRestoreVersion}
  oncancel={cancelRestoreVersion}
/>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  /* The tool lays itself out by its own width, not the viewport, so it
  fits a full page, a side panel, the assistant dock or a phone. */
  .smrt-content-versions-tool__root {
    container-type: inline-size;
    container-name: governance-tool;
  }
  .smrt-content-versions-tool__root,
  .smrt-content-versions-tool__list,
  .smrt-content-versions-tool__card {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .smrt-content-versions-tool__toolbar,
  .smrt-content-versions-tool__header,
  .smrt-content-versions-tool__footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .smrt-content-versions-tool__toolbar {
    justify-content: flex-end;
  }
  .smrt-content-versions-tool__card {
    padding: 0.85rem;
  }
  .smrt-content-versions-tool__card p {
    margin: 0;
  }
  .smrt-content-versions-tool__pill {
    padding: 0.2rem 0.55rem;
  }
  .smrt-content-versions-tool__error,
  .smrt-content-versions-tool__notice {
    margin: 0;
    padding: 0.75rem 0.9rem;
  }
  @container governance-tool (max-width: 30rem) {
    .smrt-content-versions-tool__toolbar {
      justify-content: stretch;
    }
    .smrt-content-versions-tool__toolbar :global(button),
    .smrt-content-versions-tool__footer :global(button) {
      width: 100%;
    }
    .smrt-content-versions-tool__footer {
      flex-direction: column;
      align-items: stretch;
    }
  }
}

@layer smrt.theme {
  .smrt-content-versions-tool__card {
    background: var(--smrt-card-background, var(--smrt-color-surface));
    border: var(--smrt-card-border, var(--smrt-hairline));
    box-shadow: var(--smrt-card-shadow, none);
    border-radius: 0.75rem;
  }
  .smrt-content-versions-tool__card span,
  .smrt-content-versions-tool__empty {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-medium-size, 0.85rem);
  }
  .smrt-content-versions-tool__pill {
    border-radius: var(--smrt-radius-full);
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    font-weight: var(--smrt-typography-weight-bold, 700);
    text-transform: capitalize;
  }
  .smrt-content-versions-tool__pill--neutral {
    background: color-mix(in srgb, var(--smrt-color-primary) 14%, transparent);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-content-versions-tool__error,
  .smrt-content-versions-tool__notice {
    border-radius: 0.6rem;
    font-size: var(--smrt-typography-body-medium-size, 0.9rem);
  }
  .smrt-content-versions-tool__error {
    background: color-mix(in srgb, var(--smrt-color-error) 10%, transparent);
    color: var(--smrt-color-on-error-container);
  }
  .smrt-content-versions-tool__notice {
    background: color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
    color: var(--smrt-color-on-primary-container);
  }
}

</style>
