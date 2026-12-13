<!--
  The Help page: report a problem, then read and reply to your own requests.
  Renders nothing unless the server says support is configured. While mounted
  the same operations are WebMCP tools, and each write asks the person.
-->
<script lang="ts">
import { SUPPORT_OPERATIONS } from '@happyvertical/smrt-product-kit/support/operations';
import {
  createSupportApi,
  MyRequests,
  ReportProblem,
  type ReportProblemProps,
  type SupportApi,
} from '@happyvertical/smrt-product-kit/svelte';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { M } from '../../i18n/strings.support.js';
import OperationTools from '../recipe-settings/OperationTools.svelte';
import { supportOperationCall } from './call.js';
import type { SupportCenterProps } from './types.js';

let {
  api,
  basePath,
  clientInfo,
  diagnosticsExtra,
  timeZone,
  agentTools,
  confirmToolWrite,
  onchange,
}: SupportCenterProps = $props();
const { t } = useI18n();

// Signed-in people only: never fall back to a guest session, and
// `createSupportSurface` exposes text/screenshot routes without voice/transcribe.
const client: SupportApi = untrack(
  () =>
    api ?? createSupportApi({ basePath, allowGuest: false, voiceNotes: false }),
);
const host = {
  call: supportOperationCall(client),
  get agentTools() {
    return agentTools;
  },
  confirmToolWrite: untrack(() => confirmToolWrite),
  get onchange() {
    return onchange;
  },
};

let enabled = $state(false);
let version = $state(0);

$effect(() => {
  client.status().then(
    (status) => {
      enabled = status.enabled === true;
    },
    () => {
      enabled = false;
    },
  );
});

const reload = () => {
  version += 1;
};
const report = $derived<ReportProblemProps>({
  api: client,
  clientInfo,
  diagnosticsExtra,
  onsubmitted: reload,
});
</script>

{#if enabled}
  <div class="smrt-support-center__root" data-smrt-component="SupportCenter">
    <ReportProblem {...report} />
    {#key version}
      <MyRequests api={client} {timeZone} />
    {/key}
  </div>
  <OperationTools
    group="support"
    operations={SUPPORT_OPERATIONS}
    {host}
    onagentwrite={reload}
    confirmText={{
      title: t(M['ui.support.agent_title']),
      message: t(M['ui.support.agent_message']),
    }}
  />
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-support-center__root {
    display: grid;
    gap: var(--smrt-spacing-6);
  }
}
</style>
