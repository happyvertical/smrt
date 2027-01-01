<script lang="ts">
import { formatLocalizedNumber, useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  ShellConnection,
  ShellConnectionState,
  ShellConnections,
  ShellOutbox,
  ShellOutboxSummary,
} from '@happyvertical/smrt-web';
import WorkspaceAccountMenu from '../components/workspace/admin-shell/WorkspaceAccountMenu.svelte';
import { M } from '../i18n/strings.workspace.js';

export interface Props {
  /** Use the host controller that admits each tenant and owns the active session. */
  connections: ShellConnections;
  /** Provide safe labels for the choices the host wants to offer. Omit to hide the picker. */
  label?: (connection: ShellConnection) => string;
  /** The current owner's outbox only. Leave out to show just the connections. */
  outbox?: Pick<ShellOutbox, 'scope' | 'subscribe' | 'summary' | 'resume'>;
  /** Open app-owned review. Resolving a conflict never happens automatically. */
  onReview?: (
    connection: ShellConnection,
    summary: ShellOutboxSummary,
  ) => unknown;
}

let { connections, label, outbox, onReview }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const count = (value: number) =>
  formatLocalizedNumber(value, { locale: i18n.locale });

const active = $derived(
  $connections.status === 'active' ? $connections.connection : undefined,
);
const choices = $derived.by(() => {
  const describe = label;
  return describe && connections.connections.length > 1
    ? connections.connections.map((connection) => ({
        id: connection.id,
        label: describe(connection),
      }))
    : [];
});
const queue = $derived(
  $connections.status === 'active' &&
    outbox &&
    connections.matches(outbox.scope)
    ? outbox
    : undefined,
);

let report = $state.raw<{
  owner: ShellConnectionState;
  source: Props['outbox'];
  value?: ShellOutboxSummary;
}>();
const current = $derived(
  report && report.owner === $connections && report.source === queue
    ? report
    : undefined,
);
let running = $state.raw<ShellConnectionState>();
let failed = $state.raw<ShellConnectionState>();
const busy = $derived(
  running === $connections || $connections.status === 'connecting',
);

$effect(() => {
  const source = queue;
  const owner = $connections;
  report = undefined;
  if (!source) return;
  // Both a newer notification and replacing the active owner invalidate slow reads.
  let revision = 0;
  const refresh = async () => {
    const read = ++revision;
    try {
      const value = await source.summary();
      if (read === revision && connections.matches(source.scope)) {
        report = { owner, source, value };
      }
    } catch {
      if (read === revision) report = { owner, source };
    }
  };
  try {
    const unsubscribe = source.subscribe(refresh);
    return () => {
      revision++;
      unsubscribe();
    };
  } catch {
    // An old outbox can already be disposed during a same-tenant reauthorization.
    revision++;
    report = { owner, source };
  }
});

async function run(action: () => unknown) {
  if (busy) return;
  const owner = $connections;
  running = owner;
  failed = undefined;
  try {
    await action();
  } catch {
    if (connections.state === owner) failed = owner;
  } finally {
    if (running === owner) running = undefined;
  }
}

function review() {
  const connection = active;
  const value = current?.value;
  if (connection && value && queue && connections.matches(queue.scope)) {
    void run(() => onReview?.(connection, value));
  }
}
</script>

{#if $connections.status !== 'disposed' && $connections.status !== 'suspended'}
  <div data-smrt-component="ShellControls">
    {#if choices.length}
      <WorkspaceAccountMenu
        userName={t(M['ui.shell_controls.connection'])}
        tenants={choices}
        currentTenantId={active?.id}
        disabled={busy}
        onTenantSelect={(id) => run(() => connections.select(id))}
      />
    {/if}
    {#if $connections.status === 'connecting'}
      <span role="status">{t(M['ui.shell_controls.connecting'])}</span>
    {:else if $connections.status === 'idle' && label && connections.connections.length === 1 && connections.connections[0].target !== 'local'}
      {@const choice = connections.connections[0]}
      <Button variant="secondary" disabled={busy} onclick={() => run(() => connections.select(choice.id))}>
        {t(M['ui.shell_controls.connect'], { label: label(choice) })}
      </Button>
    {:else if $connections.status === 'denied' || current?.value?.requiresAuth}
      <Button variant="secondary" disabled={busy} onclick={() => run(() => connections.resume())}>
        {t(M['ui.shell_controls.reauthorize'])}
      </Button>
    {:else if current && !current.value}
      <span role="alert">{t(M['ui.shell_controls.unavailable'])}</span>
    {:else if current?.value}
      {@const summary = current.value}
      {@const pending = summary.pending + summary.draft + summary.failed + summary.conflict}
      {#if pending}
        <span role="status">
          {t(M['ui.shell_controls.unsent'], { count: count(pending) })}
          {#if summary.uploading}{t(M['ui.shell_controls.syncing'])}{/if}
          {#if summary.conflict}{t(M['ui.shell_controls.conflicts'], { count: count(summary.conflict) })}{/if}
          {#if summary.failed}{t(M['ui.shell_controls.failed'], { count: count(summary.failed) })}{/if}
        </span>
        {#if summary.pending && !summary.uploading}
          <Button variant="secondary" disabled={busy} onclick={() => run(() => queue?.resume())}>
            {t(M['ui.shell_controls.sync'])}
          </Button>
        {/if}
        {#if onReview}
          <Button variant="secondary" disabled={busy} onclick={review}>
            {t(summary.conflict ? M['ui.shell_controls.review_conflicts'] : M['ui.shell_controls.review'])}
          </Button>
        {/if}
      {/if}
    {/if}
    {#if failed === $connections}<span role="alert">{t(M['ui.shell_controls.action_failed'])}</span>{/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem);
    overflow-wrap: anywhere;
  }
}
</style>
