<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
import type {
  BackupRefusalCode,
  BackupState,
  FoundBackups,
} from '#lib/server/backup.js';
import { ApiError, api } from '#lib/ui/api.js';
import { createLocalizedFormat } from '#lib/ui/format.js';
import { M as ShellM } from '../../../i18n/messages.js';
import type { PageProps } from './$types';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const format = $derived(createLocalizedFormat(shellT, shellI18n.locale));

/** While something is going on, and otherwise. */
const BUSY_POLL_MS = 2_000;
const POLL_MS = 30_000;

const reasons = {
  invalid: ShellM['app_shell.backup.refused'],
  failed: ShellM['app_shell.backup.refused'],
  not_saved: ShellM['app_shell.backup.refused'],
  busy: ShellM['app_shell.backup.p_busy'],
  no_target: ShellM['app_shell.backup.p_no_target'],
  vault_not_offered: ShellM['app_shell.backup.p_not_offered'],
  code_not_kept: ShellM['app_shell.backup.p_code_not_kept'],
  code_exists: ShellM['app_shell.backup.p_code_exists'],
  code_needed: ShellM['app_shell.backup.p_code_needed'],
  code_wrong: ShellM['app_shell.backup.p_code_wrong'],
  settings_damaged: ShellM['app_shell.backup.p_settings'],
  folder_unusable: ShellM['app_shell.backup.p_folder'],
  sign_in_needed: ShellM['app_shell.backup.p_sign_in'],
  lapsed: ShellM['app_shell.backup.issue_lapsed'],
  restore_first: ShellM['app_shell.backup.read_only'],
  vault_busy: ShellM['app_shell.backup.p_vault_busy'],
  vault_unreachable: ShellM['app_shell.backup.issue_unavailable'],
  vault_refused: ShellM['app_shell.backup.p_refused'],
  backup_damaged: ShellM['app_shell.backup.p_damaged'],
  no_backups: ShellM['app_shell.backup.p_none'],
  other_computer: ShellM['app_shell.backup.p_other'],
  other_kind: ShellM['app_shell.backup.p_other_kind'],
  newer_missing: ShellM['app_shell.backup.p_newer'],
  head_unverified: ShellM['app_shell.backup.p_unverified'],
  head_mismatch: ShellM['app_shell.backup.p_mismatch'],
  head_rolled_back: ShellM['app_shell.backup.p_rolled_back'],
  head_forked: ShellM['app_shell.backup.p_forked'],
} satisfies Record<BackupRefusalCode, string>;
const issues = {
  'subscription-lapsed': ShellM['app_shell.backup.issue_lapsed'],
  'relay-unavailable': ShellM['app_shell.backup.issue_unavailable'],
  'position-unreadable': ShellM['app_shell.backup.issue_position'],
} satisfies Record<
  NonNullable<NonNullable<BackupState['vault']>['issue']>,
  string
>;

let { data }: PageProps = $props();
let backup: BackupState = $state(untrack(() => data));
let target = $state(untrack(() => data.target ?? ''));
let folder = $state(untrack(() => data.folder ?? ''));
let schedule = $state(untrack(() => data.schedule));
let busy = $state(false);
let message = $state('');
let failure: { part: string; code: string } | null = $state(null);
/** The new code, only while this page shows it. */
let code = $state('');
let typed = $state('');

let source: 'folder' | 'vault' = $state(
  untrack(() => (data.vault && data.restore.vault ? 'vault' : 'folder')),
);
let restoreFolder = $state(untrack(() => data.folder ?? ''));
let found = $state<FoundBackups | null>(null);
let chosen = $state('');
let restoreCode = $state('');
let expectHead = $state('');
let retired = $state(false);
let accepted = $state(false);
/** What the last refusal asks the person to decide. */
let asks: string[] = $state([]);
let confirming = $state(false);

const vaultShown = $derived(backup.vaultOffered || backup.target === 'vault');
const snapshots = $derived(
  (found?.sets ?? []).flatMap((set) =>
    set.snapshots.map((snapshot) => ({
      ...snapshot,
      set: set.id,
      needsCode: set.needsCode,
      key: `${set.id}/${snapshot.id}`,
    })),
  ),
);
const pick = $derived(snapshots.find(({ key }) => key === chosen));
const wantsCode = $derived(
  source === 'folder'
    ? pick?.needsCode === true
    : backup.restore.vault?.needsCode !== false || asks.includes('code_needed'),
);

const path = '/api/shell/backup';
const call = async <T = BackupState>(
  to = '',
  method = 'GET',
  body?: unknown,
): Promise<T> =>
  (await api<T>(`${path}${to}`, { method, body, target: null })).data;
const codeOf = (error: unknown) =>
  error instanceof ApiError && error.code && error.code in reasons
    ? error.code
    : 'failed';
const reason = (code: string) => shellT(reasons[code as BackupRefusalCode]);

/** One owner action; a refusal is told in the section it belongs to. */
async function act(part: string, run: () => Promise<void>): Promise<boolean> {
  busy = true;
  message = '';
  failure = null;
  try {
    await run();
    return true;
  } catch (error) {
    failure = { part, code: codeOf(error) };
    return false;
  } finally {
    busy = false;
  }
}

function save(event: SubmitEvent) {
  event.preventDefault();
  void act('where', async () => {
    backup = await call('', 'PUT', {
      target: target || null,
      schedule,
      ...(target === 'folder' ? { folder } : {}),
    });
    folder = backup.folder ?? '';
    code = '';
    typed = '';
    message = shellT(ShellM['app_shell.backup.saved']);
  });
}

const createCode = () =>
  act('code', async () => {
    code = (await call<{ code: string }>('/code', 'POST')).code;
    typed = '';
  });

function confirmCode(event: SubmitEvent) {
  event.preventDefault();
  void act('code', async () => {
    backup = await call('/code', 'PUT', { code: typed });
    code = '';
    typed = '';
    message = shellT(ShellM['app_shell.backup.code_kept']);
  });
}

const run = () =>
  act('status', async () => {
    backup = await call('/run', 'POST');
  });

function find(event: SubmitEvent) {
  event.preventDefault();
  found = null;
  asks = [];
  void act('restore', async () => {
    found = await call<FoundBackups>('/restore/find', 'POST', {
      folder: restoreFolder,
    });
    chosen = snapshots[0]?.key ?? '';
  });
}

async function restore() {
  const done = await act('restore', async () => {
    backup = await call('/restore', 'POST', {
      source,
      ...(source === 'folder'
        ? { folder: restoreFolder, set: pick?.set, snapshot: pick?.id }
        : {
            ...(expectHead.trim() ? { expectHead } : {}),
            ...(accepted ? { acceptUnverifiedHead: true } : {}),
          }),
      ...(wantsCode ? { code: restoreCode } : {}),
      ...(retired ? { originRetired: true } : {}),
    });
    restoreCode = '';
  });
  confirming = false;
  if (!done && failure && !asks.includes(failure.code))
    asks = [...asks, failure.code];
}

const cancelRestore = () =>
  act('restore', async () => {
    backup = await call('/restore', 'DELETE');
  });

const nextLine = $derived(
  !backup.nextRunAt
    ? shellT(ShellM['app_shell.backup.next_none'])
    : Date.parse(backup.nextRunAt) <= Date.now()
      ? shellT(ShellM['app_shell.backup.next_soon'])
      : format.timeAgo(backup.nextRunAt),
);

const restarting = $derived(backup.restore.prepared?.restarts === true);
async function look() {
  if (busy || document.hidden) return;
  const now = await call().catch((error: unknown) => {
    // The restored data may not know this session.
    if (restarting && error instanceof ApiError && error.status === 401)
      location.reload();
    return null;
  });
  if (!now || busy) return;
  // Everything on screen came from the replaced data.
  if (restarting && !now.restore.prepared) location.reload();
  else backup = now;
}
// Started again when a backup begins or ends, so that its end shows soon.
$effect(() => {
  const timer = setInterval(
    look,
    backup.running || restarting ? BUSY_POLL_MS : POLL_MS,
  );
  return () => clearInterval(timer);
});
</script>

{#snippet refusal(part: string)}
  {#if failure?.part === part}
    <p class="smrt-app-shell__alert smrt-app-shell__alert-error" role="alert">{reason(failure.code)}</p>
  {/if}
{/snippet}

<svelte:head><title>{shellT(ShellM['app_shell.backup.title'])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellBackupSettings">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>{shellT(ShellM['app_shell.backup.title'])}</h1>
      <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.backup.intro'])}</p>
    </div>
  </header>

  {#if backup.restore.prepared}
    <section class="smrt-app-shell__card" data-smrt-part="prepared">
      <p role="status">
        {shellT(ShellM[backup.restore.prepared.restarts ? 'app_shell.backup.restarting' : 'app_shell.backup.reopen'])}
      </p>
      {#if !backup.restore.prepared.restarts}
        <Button variant="secondary" size="sm" disabled={busy} onclick={cancelRestore}>
          {shellT(ShellM['app_shell.backup.cancel'])}
        </Button>
      {/if}
    </section>
  {/if}

  <section class="smrt-app-shell__card" data-smrt-part="where" aria-labelledby="backup-where">
    <h2 id="backup-where">{shellT(ShellM['app_shell.backup.where_title'])}</h2>
    <form onsubmit={save}>
      <div class="smrt-app-shell__field">
        <label for="backup-target">{shellT(ShellM['app_shell.backup.target'])}</label>
        <select id="backup-target" bind:value={target} disabled={busy}>
          <option value="">{shellT(ShellM['app_shell.backup.target_none'])}</option>
          <option value="folder">{shellT(ShellM['app_shell.backup.target_folder'])}</option>
          {#if vaultShown}<option value="vault">{shellT(ShellM['app_shell.backup.target_vault'])}</option>{/if}
        </select>
      </div>
      {#if target === 'folder'}
        <div class="smrt-app-shell__field">
          <label for="backup-folder">{shellT(ShellM['app_shell.backup.folder'])}</label>
          <input id="backup-folder" type="text" required autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="backup-folder-help" bind:value={folder} disabled={busy} />
          <p id="backup-folder-help" class="smrt-app-shell__muted">{shellT(ShellM['app_shell.backup.folder_help'])}</p>
        </div>
      {/if}
      {#if target}
        <div class="smrt-app-shell__field">
          <label for="backup-schedule">{shellT(ShellM['app_shell.backup.schedule'])}</label>
          <select id="backup-schedule" bind:value={schedule} disabled={busy}>
            <option value="daily">{shellT(ShellM['app_shell.backup.schedule_daily'])}</option>
            <option value="weekly">{shellT(ShellM['app_shell.backup.schedule_weekly'])}</option>
            <option value="off">{shellT(ShellM['app_shell.backup.schedule_off'])}</option>
          </select>
        </div>
      {/if}
      <Button type="submit" variant="secondary" size="sm" disabled={busy}>{shellT(ShellM['app_shell.backup.save'])}</Button>
    </form>
    {@render refusal('where')}
  </section>

  {#if backup.code === 'create' || backup.code === 'enter'}
    <section class="smrt-app-shell__card" data-smrt-part="code" aria-labelledby="backup-code">
      <h2 id="backup-code">{shellT(ShellM['app_shell.backup.code_title'])}</h2>
      <p>{shellT(ShellM[backup.code === 'enter' ? 'app_shell.backup.code_enter_why' : 'app_shell.backup.code_why'])}</p>
      {#if code}
        <p>{shellT(ShellM['app_shell.backup.code_shown'])}</p>
        <p class="smrt-app-shell__recovery" data-smrt-part="recovery-code"><code>{code}</code></p>
      {/if}
      {#if code || backup.code === 'enter'}
        <form onsubmit={confirmCode}>
          <div class="smrt-app-shell__field">
            <label for="backup-code-typed">{shellT(ShellM[code ? 'app_shell.backup.code_type' : 'app_shell.backup.code_enter'])}</label>
            <input id="backup-code-typed" type="text" required autocomplete="off" autocapitalize="characters" spellcheck="false" bind:value={typed} disabled={busy} />
          </div>
          <Button type="submit" size="sm" disabled={busy}>{shellT(ShellM['app_shell.backup.code_confirm'])}</Button>
        </form>
      {/if}
      {#if backup.code === 'create'}
        <Button variant={code ? 'secondary' : 'primary'} size="sm" disabled={busy} onclick={createCode}>
          {shellT(ShellM[code ? 'app_shell.backup.code_new' : 'app_shell.backup.code_create'])}
        </Button>
      {/if}
      {@render refusal('code')}
    </section>
  {/if}

  {#if backup.target || backup.problem || backup.vault}
    <section class="smrt-app-shell__card" data-smrt-part="status" aria-labelledby="backup-status">
      <h2 id="backup-status">{shellT(ShellM['app_shell.backup.status_title'])}</h2>
      {#if backup.problem}
        <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" data-smrt-part="problem">
          {#if backup.problem.at}{shellT(ShellM['app_shell.backup.failed_at'], { when: format.timeAgo(backup.problem.at) })}{/if}
          {reason(backup.problem.code)}
          {#if backup.nextRunAt}{shellT(ShellM['app_shell.backup.retries'])}{/if}
        </p>
      {/if}
      {#if backup.target}
        <dl>
          <dt>{shellT(ShellM['app_shell.backup.last'])}</dt>
          <dd data-smrt-part="last">
            {backup.last
              ? shellT(ShellM['app_shell.backup.last_value'], {
                  when: format.timeAgo(backup.last.at),
                  size: format.fileSize(backup.last.byteSize),
                })
              : shellT(ShellM['app_shell.backup.never'])}
          </dd>
          <dt>{shellT(ShellM['app_shell.backup.next'])}</dt>
          <dd data-smrt-part="next">{nextLine}</dd>
          {#if backup.vault?.fingerprint}
            <dt>{shellT(ShellM['app_shell.backup.fingerprint'])}</dt>
            <dd>
              <code data-smrt-part="fingerprint">{backup.vault.fingerprint}</code>
              <span class="smrt-app-shell__muted">{shellT(ShellM['app_shell.backup.fingerprint_help'])}</span>
            </dd>
          {/if}
        </dl>
      {/if}
      {#if backup.vault}
        {#if !backup.vault.writable}
          <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" data-smrt-part="read-only">
            {shellT(ShellM['app_shell.backup.read_only'])}
            {#if backup.vault.action === 'restore-first' && backup.restore.vault}{shellT(ShellM['app_shell.backup.action_restore'])}{/if}
            {shellT(ShellM['app_shell.backup.action_leave'])}
          </p>
        {/if}
        {#if backup.vault.issue}
          <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" data-smrt-part="vault-issue">{shellT(issues[backup.vault.issue])}</p>
        {/if}
        {#if backup.vault.chain === 'unfollowed'}
          <p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.backup.chain_unfollowed'])}</p>
        {:else if backup.vault.chain === 'unreadable'}
          <p class="smrt-app-shell__alert smrt-app-shell__alert-warn">{shellT(ShellM['app_shell.backup.chain_unreadable'])}</p>
        {/if}
        {#if backup.vault.pending}<p class="smrt-app-shell__muted">{shellT(ShellM['app_shell.backup.pending'])}</p>{/if}
      {/if}
      {#if backup.code === 'kept'}
        <Button size="sm" disabled={busy || backup.running} onclick={run}>
          {shellT(ShellM[backup.running ? 'app_shell.backup.running' : 'app_shell.backup.run'])}
        </Button>
      {/if}
      {@render refusal('status')}
    </section>
  {/if}

  <section class="smrt-app-shell__card" data-smrt-part="restore" aria-labelledby="backup-restore">
    <h2 id="backup-restore">{shellT(ShellM['app_shell.backup.restore_title'])}</h2>
    <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.backup.restore_help'])}</p>
    {#if backup.restore.result}
      {@const { at, problem, previous } = backup.restore.result}
      <p class="smrt-app-shell__alert" class:smrt-app-shell__alert-warn={problem !== null} data-smrt-part="result">
        {#if problem}
          {shellT(ShellM['app_shell.backup.not_restored'], { when: format.timeAgo(at) })}
          {reason(problem)}
        {:else}
          {shellT(ShellM['app_shell.backup.restored'], { when: format.timeAgo(at) })}
          {#if previous}{shellT(ShellM['app_shell.backup.previous'], { path: previous })}{/if}
        {/if}
      </p>
    {/if}
    {#if backup.restore.vault}
      <div class="smrt-app-shell__field">
        <label for="backup-source">{shellT(ShellM['app_shell.backup.restore_from'])}</label>
        <select id="backup-source" bind:value={source} disabled={busy}>
          <option value="folder">{shellT(ShellM['app_shell.backup.target_folder'])}</option>
          <option value="vault">{shellT(ShellM['app_shell.backup.target_vault'])}</option>
        </select>
      </div>
    {/if}
    {#if source === 'folder'}
      <form onsubmit={find}>
        <div class="smrt-app-shell__field">
          <label for="backup-restore-folder">{shellT(ShellM['app_shell.backup.folder'])}</label>
          <input id="backup-restore-folder" type="text" required autocomplete="off" autocapitalize="none" spellcheck="false" bind:value={restoreFolder} oninput={() => (found = null)} disabled={busy} />
        </div>
        <Button type="submit" variant="secondary" size="sm" disabled={busy}>{shellT(ShellM['app_shell.backup.find'])}</Button>
      </form>
    {/if}
    {#if source === 'vault' || pick}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          confirming = true;
        }}
      >
        {#if source === 'folder'}
          <div class="smrt-app-shell__field">
            <label for="backup-snapshot">{shellT(ShellM['app_shell.backup.which'])}</label>
            <select id="backup-snapshot" bind:value={chosen} disabled={busy}>
              {#each snapshots as snapshot (snapshot.key)}
                <option value={snapshot.key}>{format.fullTime(snapshot.at)} ({format.fileSize(snapshot.byteSize)})</option>
              {/each}
            </select>
          </div>
        {/if}
        {#if wantsCode}
          <div class="smrt-app-shell__field">
            <label for="backup-restore-code">{shellT(ShellM['app_shell.backup.code_enter'])}</label>
            <input id="backup-restore-code" type="text" required autocomplete="off" autocapitalize="characters" spellcheck="false" bind:value={restoreCode} disabled={busy} />
          </div>
        {/if}
        {#if source === 'vault'}
          <div class="smrt-app-shell__field">
            <label for="backup-expect">{shellT(ShellM['app_shell.backup.expect'])}</label>
            <input id="backup-expect" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" bind:value={expectHead} disabled={busy} />
          </div>
        {/if}
        {#if wantsCode || asks.includes('other_computer') || backup.restore.result?.problem === 'other_computer'}
          <label class="smrt-app-shell__consent"><input type="checkbox" id="backup-retired" bind:checked={retired} disabled={busy} /> {shellT(ShellM['app_shell.backup.retired'])}</label>
        {/if}
        {#if source === 'vault' && (asks.includes('newer_missing') || asks.includes('head_unverified') || backup.restore.result?.problem === 'head_unverified')}
          <label class="smrt-app-shell__consent"><input type="checkbox" id="backup-accept" bind:checked={accepted} disabled={busy} /> {shellT(ShellM['app_shell.backup.accept'])}</label>
        {/if}
        <Button type="submit" variant="secondary" size="sm" disabled={busy || backup.running}>{shellT(ShellM['app_shell.backup.restore'])}</Button>
      </form>
    {/if}
    {@render refusal('restore')}
  </section>

  <p role="status" aria-live="polite">{message}</p>
</div>

<ConfirmDialog
  open={confirming}
  title={shellT(ShellM['app_shell.backup.restore_confirm'])}
  confirmLabel={shellT(ShellM['app_shell.backup.restore_do'])}
  danger
  {busy}
  onconfirm={restore}
  oncancel={() => {
    confirming = false;
  }}
>
  <p>{shellT(ShellM['app_shell.backup.restore_confirm_body'])}</p>
</ConfirmDialog>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  form {
    display: grid;
    gap: 0.75rem;
    margin-block: 0.75rem;
  }
  form > :global(button) {
    justify-self: start;
  }
  dd {
    margin: 0 0 0.75rem;
  }
  .smrt-app-shell__recovery {
    overflow-wrap: anywhere;
    user-select: all;
  }
  .smrt-app-shell__consent {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
  }
}

@layer smrt.theme {
  h2 {
    font-size: 1.125rem;
  }
  dt {
    font-weight: 600;
  }
  .smrt-app-shell__recovery {
    font-size: 1.25rem;
  }
}

</style>
