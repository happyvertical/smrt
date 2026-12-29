<!--
  BackupSettings: back up the app's data, and restore it. For the owner, on the
  computer that holds the data. The host renders the page's own heading.
-->
<script lang="ts">
import type {
  BackupRefusalCode,
  BackupState,
  FoundBackups,
  ServiceAccountView,
} from '@happyvertical/smrt-types';
import { Alert, ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import {
  Checkbox,
  Form,
  FormGroup,
  Input,
  Select,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { M } from '../../i18n/strings.local-services.js';
import ServiceNotice from './ServiceNotice.svelte';
import ServiceSection from './ServiceSection.svelte';
import { callService, ServiceError, serviceFormat } from './service-client.js';

const i18n = useI18n();
const { t } = i18n;
const format = $derived(
  serviceFormat(i18n.locale, t(M['ui.local_services.now'])),
);

/** While something is going on, and otherwise. */
const BUSY_POLL_MS = 2_000;
const POLL_MS = 30_000;

const reasons = {
  invalid: M['ui.backup.refused'],
  failed: M['ui.backup.refused'],
  not_saved: M['ui.backup.refused'],
  busy: M['ui.backup.p_busy'],
  no_target: M['ui.backup.p_no_target'],
  vault_not_offered: M['ui.backup.p_not_offered'],
  code_not_kept: M['ui.backup.p_code_not_kept'],
  code_exists: M['ui.backup.p_code_exists'],
  joined_elsewhere: M['ui.backup.p_joined_elsewhere'],
  connect_code: M['ui.backup.p_connect_code'],
  service_unreachable: M['ui.backup.p_service'],
  code_needed: M['ui.backup.p_code_needed'],
  code_wrong: M['ui.backup.p_code_wrong'],
  settings_damaged: M['ui.backup.p_settings'],
  folder_unusable: M['ui.backup.p_folder'],
  sign_in_needed: M['ui.backup.p_sign_in'],
  lapsed: M['ui.backup.issue_lapsed'],
  restore_first: M['ui.backup.read_only'],
  vault_busy: M['ui.backup.p_vault_busy'],
  vault_unreachable: M['ui.backup.issue_unavailable'],
  vault_refused: M['ui.backup.p_refused'],
  backup_damaged: M['ui.backup.p_damaged'],
  no_backups: M['ui.backup.p_none'],
  other_computer: M['ui.backup.p_other'],
  other_kind: M['ui.backup.p_other_kind'],
  newer_missing: M['ui.backup.p_newer'],
  head_unverified: M['ui.backup.p_unverified'],
  head_mismatch: M['ui.backup.p_mismatch'],
  head_rolled_back: M['ui.backup.p_rolled_back'],
  head_forked: M['ui.backup.p_forked'],
  path_too_long: M['ui.backup.p_path'],
} satisfies Record<BackupRefusalCode, string>;
const accounts = {
  connected: M['ui.backup.account_connected'],
  not_included: M['ui.backup.account_not_included'],
  unreachable: M['ui.backup.account_unreachable'],
  refused: M['ui.backup.account_refused'],
  unreadable: M['ui.backup.account_unreadable'],
} satisfies Record<
  Exclude<ServiceAccountView['state'], 'not_connected'>,
  string
>;
const issues = {
  'subscription-lapsed': M['ui.backup.issue_lapsed'],
  'relay-unavailable': M['ui.backup.issue_unavailable'],
  'position-unreadable': M['ui.backup.issue_position'],
} satisfies Record<
  NonNullable<NonNullable<BackupState['vault']>['issue']>,
  string
>;

let {
  initial,
  endpoint = '/api/shell/backup',
}: {
  /** Server-loaded state to show first; the panel then refreshes it. */
  initial: BackupState;
  /** Where the backup routes are mounted. */
  endpoint?: string;
} = $props();
let backup: BackupState = $state(untrack(() => initial));
let target = $state(untrack(() => initial.target ?? ''));
let folder = $state(untrack(() => initial.folder ?? ''));
let schedule = $state(untrack(() => initial.schedule));
let busy = $state(false);
let message = $state('');
let failure: { part: string; code: string } | null = $state(null);
/** The new code, only while this page shows it. */
let code = $state('');
let typed = $state('');
let accountCode = $state('');
let disconnecting = $state(false);

let source: 'folder' | 'vault' = $state(
  untrack(() => (initial.vault && initial.restore.vault ? 'vault' : 'folder')),
);
let restoreFolder = $state(untrack(() => initial.folder ?? ''));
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

const call = <T = BackupState>(to = '', method = 'GET', body?: unknown) =>
  callService<T>(`${endpoint}${to}`, method, body);
const codeOf = (error: unknown) =>
  error instanceof ServiceError && error.code && error.code in reasons
    ? error.code
    : 'failed';
const reason = (code: string) => t(reasons[code as BackupRefusalCode]);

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

/** With the typed code, or to finish or ask again without one. */
const connect = (withCode = false) =>
  act('account', async () => {
    backup = await call(
      '/account',
      'POST',
      withCode ? { code: accountCode } : {},
    );
    accountCode = '';
    // The person came for the vault: offer it, and let them save.
    if (backup.vaultOffered && !backup.target && !target) target = 'vault';
  });

async function disconnect() {
  await act('account', async () => {
    backup = await call('/account', 'DELETE');
  });
  disconnecting = false;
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
    message = t(M['ui.backup.saved']);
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
    message = t(M['ui.backup.code_kept']);
  }).then(async (done) => {
    if (done || failure?.code !== 'joined_elsewhere') return;
    // The code on screen opens nothing any more.
    code = '';
    typed = '';
    backup = await call().catch(() => backup);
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
    ? t(M['ui.backup.next_none'])
    : Date.parse(backup.nextRunAt) <= Date.now()
      ? t(M['ui.backup.next_soon'])
      : format.timeAgo(backup.nextRunAt),
);

const restarting = $derived(backup.restore.prepared?.restarts === true);
async function look() {
  if (busy || document.hidden) return;
  const now = await call().catch((error: unknown) => {
    // The restored data may not know this session.
    if (restarting && error instanceof ServiceError && error.status === 401)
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

{#snippet disconnection()}{t(M['ui.backup.account_disconnect_body'])}{/snippet}
{#snippet confirmation()}{t(M['ui.backup.restore_confirm_body'])}{/snippet}

{#snippet refusal(part: string)}
  {#if failure?.part === part}
    <Alert variant="error">{reason(failure.code)}</Alert>
  {/if}
{/snippet}

<div class="smrt-backup-settings__root" data-smrt-component="BackupSettings">
  {#if backup.restore.prepared}
    <ServiceSection part="prepared">
      <p role="status">
        {t(M[backup.restore.prepared.restarts ? 'ui.backup.restarting' : 'ui.backup.reopen'])}
      </p>
      {#if !backup.restore.prepared.restarts}
        <Button variant="secondary" size="sm" disabled={busy} onclick={cancelRestore}>
          {t(M['ui.backup.cancel'])}
        </Button>
      {/if}
    </ServiceSection>
  {/if}

  {#if backup.account}
    <ServiceSection part="account" id="backup-account" title={t(M['ui.backup.account_title'])}>
      {#if backup.account.state === 'not_connected'}
        {#if backup.account.mayBeHeld}
          <ServiceNotice part="account-held" warning>{t(M['ui.backup.account_may_be_held'])}</ServiceNotice>
        {/if}
        <p>{t(M['ui.backup.account_why'])}</p>
        {#if backup.account.pending}
          <ServiceNotice part="account-pending" warning>{t(M['ui.backup.account_cut_off'])}</ServiceNotice>
          <Button size="sm" disabled={busy} onclick={() => connect()}>{t(M['ui.backup.account_retry'])}</Button>
        {/if}
        <Form
          onsubmit={(event) => {
            event.preventDefault();
            void connect(true);
          }}
        >
          <FormGroup id="backup-account-code" label={t(M['ui.backup.account_code'])}>
            <Input type="text" required autocomplete="off" autocapitalize="characters" spellcheck="false" interaction={false} bind:value={accountCode} disabled={busy} />
          </FormGroup>
          <Button type="submit" variant={backup.account.pending ? 'secondary' : 'primary'} size="sm" disabled={busy}>{t(M['ui.backup.account_connect'])}</Button>
        </Form>
      {:else}
        <ServiceNotice part="account-state" warning={backup.account.state !== 'connected'}>
          {t(accounts[backup.account.state])}
        </ServiceNotice>
        {#if backup.account.state === 'not_included' || backup.account.state === 'unreachable'}
          <Button size="sm" disabled={busy} onclick={() => connect()}>{t(M['ui.backup.account_check'])}</Button>
        {/if}
        <ServiceNotice part="code-lost">{t(M['ui.backup.account_code_lost'])}</ServiceNotice>
        <Button variant="secondary" size="sm" disabled={busy} onclick={() => (disconnecting = true)}>
          {t(M['ui.backup.account_disconnect'])}
        </Button>
      {/if}
      {@render refusal('account')}
    </ServiceSection>
  {/if}

  <ServiceSection part="where" id="backup-where" title={t(M['ui.backup.where_title'])}>
    <Form onsubmit={save}>
      <FormGroup id="backup-target" label={t(M['ui.backup.target'])}>
        <Select bind:value={target} disabled={busy}>
          <option value="">{t(M['ui.backup.target_none'])}</option>
          <option value="folder">{t(M['ui.backup.target_folder'])}</option>
          {#if vaultShown}<option value="vault">{t(M['ui.backup.target_vault'])}</option>{/if}
        </Select>
      </FormGroup>
      {#if target === 'folder'}
        <FormGroup id="backup-folder" label={t(M['ui.backup.folder'])} hint={t(M['ui.backup.folder_help'])}>
          <Input type="text" required autocomplete="off" autocapitalize="none" spellcheck="false" bind:value={folder} disabled={busy} />
        </FormGroup>
      {/if}
      {#if target}
        <FormGroup id="backup-schedule" label={t(M['ui.backup.schedule'])}>
          <Select bind:value={schedule} disabled={busy}>
            <option value="daily">{t(M['ui.backup.schedule_daily'])}</option>
            <option value="weekly">{t(M['ui.backup.schedule_weekly'])}</option>
            <option value="off">{t(M['ui.backup.schedule_off'])}</option>
          </Select>
        </FormGroup>
      {/if}
      <Button type="submit" variant="secondary" size="sm" disabled={busy}>{t(M['ui.backup.save'])}</Button>
    </Form>
    {@render refusal('where')}
  </ServiceSection>

  {#if backup.code === 'create' || backup.code === 'enter'}
    <ServiceSection part="code" id="backup-code" title={t(M['ui.backup.code_title'])}>
      <p>{t(M[backup.code === 'enter' ? 'ui.backup.code_enter_why' : 'ui.backup.code_why'])}</p>
      {#if code}
        <p>{t(M['ui.backup.code_shown'])}</p>
        <p class="smrt-backup-settings__recovery" data-smrt-part="recovery-code"><code>{code}</code></p>
      {/if}
      {#if code || backup.code === 'enter'}
        <Form onsubmit={confirmCode}>
          <FormGroup id="backup-code-typed" label={t(M[code ? 'ui.backup.code_type' : 'ui.backup.code_enter'])}>
            <Input type="text" required autocomplete="off" autocapitalize="characters" spellcheck="false" interaction={false} bind:value={typed} disabled={busy} />
          </FormGroup>
          <Button type="submit" size="sm" disabled={busy}>{t(M['ui.backup.code_confirm'])}</Button>
        </Form>
      {/if}
      {#if backup.code === 'create'}
        <Button variant={code ? 'secondary' : 'primary'} size="sm" disabled={busy} onclick={createCode}>
          {t(M[code ? 'ui.backup.code_new' : 'ui.backup.code_create'])}
        </Button>
      {/if}
      {@render refusal('code')}
    </ServiceSection>
  {/if}

  {#if backup.target || backup.problem || backup.vault}
    <ServiceSection part="status" id="backup-status" title={t(M['ui.backup.status_title'])}>
      {#if backup.problem}
        <ServiceNotice part="problem" warning>
          {#if backup.problem.at}{t(M['ui.backup.failed_at'], { when: format.timeAgo(backup.problem.at) })}{/if}
          {reason(backup.problem.code)}
          {#if backup.nextRunAt}{t(M['ui.backup.retries'])}{/if}
        </ServiceNotice>
      {/if}
      {#if backup.target}
        <dl>
          <dt>{t(M['ui.backup.last'])}</dt>
          <dd data-smrt-part="last">
            {backup.last
              ? t(M['ui.backup.last_value'], {
                  when: format.timeAgo(backup.last.at),
                  size: format.fileSize(backup.last.byteSize),
                })
              : t(M['ui.backup.never'])}
          </dd>
          <dt>{t(M['ui.backup.next'])}</dt>
          <dd data-smrt-part="next">{nextLine}</dd>
          {#if backup.vault?.fingerprint}
            <dt>{t(M['ui.backup.fingerprint'])}</dt>
            <dd>
              <code data-smrt-part="fingerprint">{backup.vault.fingerprint}</code>
              <span>{t(M['ui.backup.fingerprint_help'])}</span>
            </dd>
          {/if}
        </dl>
      {/if}
      {#if backup.vault}
        {#if !backup.vault.writable}
          <ServiceNotice part="read-only" warning>
            {t(M['ui.backup.read_only'])}
            {#if backup.vault.action === 'restore-first' && backup.restore.vault}{t(M['ui.backup.action_restore'])}{/if}
            {t(M['ui.backup.action_leave'])}
          </ServiceNotice>
        {/if}
        {#if backup.vault.issue}
          <ServiceNotice part="vault-issue" warning>{t(issues[backup.vault.issue])}</ServiceNotice>
        {/if}
        {#if backup.vault.chain === 'unfollowed'}
          <ServiceNotice>{t(M['ui.backup.chain_unfollowed'])}</ServiceNotice>
        {:else if backup.vault.chain === 'unreadable'}
          <ServiceNotice warning>{t(M['ui.backup.chain_unreadable'])}</ServiceNotice>
        {/if}
        {#if backup.vault.pending}<ServiceNotice>{t(M['ui.backup.pending'])}</ServiceNotice>{/if}
      {/if}
      {#if backup.code === 'kept'}
        <Button size="sm" disabled={busy || backup.running} onclick={run}>
          {t(M[backup.running ? 'ui.backup.running' : 'ui.backup.run'])}
        </Button>
      {/if}
      {@render refusal('status')}
    </ServiceSection>
  {/if}

  <ServiceSection part="restore" id="backup-restore" title={t(M['ui.backup.restore_title'])}>
    <ServiceNotice>{t(M['ui.backup.restore_help'])}</ServiceNotice>
    {#if backup.restore.result}
      {@const { at, problem, previous } = backup.restore.result}
      <ServiceNotice part="result" warning={problem !== null}>
        {#if problem}
          {t(M['ui.backup.not_restored'], { when: format.timeAgo(at) })}
          {reason(problem)}
        {:else}
          {t(M['ui.backup.restored'], { when: format.timeAgo(at) })}
          {#if previous}{t(M['ui.backup.previous'], { path: previous })}{/if}
        {/if}
      </ServiceNotice>
    {/if}
    {#if backup.restore.vault}
      <FormGroup id="backup-source" label={t(M['ui.backup.restore_from'])}>
        <Select bind:value={source} disabled={busy}>
          <option value="folder">{t(M['ui.backup.target_folder'])}</option>
          <option value="vault">{t(M['ui.backup.target_vault'])}</option>
        </Select>
      </FormGroup>
    {/if}
    {#if source === 'folder'}
      <Form onsubmit={find}>
        <FormGroup id="backup-restore-folder" label={t(M['ui.backup.folder'])}>
          <Input type="text" required autocomplete="off" autocapitalize="none" spellcheck="false" bind:value={restoreFolder} oninput={() => (found = null)} disabled={busy} />
        </FormGroup>
        <Button type="submit" variant="secondary" size="sm" disabled={busy}>{t(M['ui.backup.find'])}</Button>
      </Form>
    {/if}
    {#if source === 'vault' || pick}
      <Form
        onsubmit={(event) => {
          event.preventDefault();
          confirming = true;
        }}
      >
        {#if source === 'folder'}
          <FormGroup id="backup-snapshot" label={t(M['ui.backup.which'])}>
            <Select bind:value={chosen} disabled={busy}>
              {#each snapshots as snapshot (snapshot.key)}
                <option value={snapshot.key}>{format.fullTime(snapshot.at)} ({format.fileSize(snapshot.byteSize)})</option>
              {/each}
            </Select>
          </FormGroup>
        {/if}
        {#if wantsCode}
          <FormGroup id="backup-restore-code" label={t(M['ui.backup.code_enter'])}>
            <Input type="text" required autocomplete="off" autocapitalize="characters" spellcheck="false" interaction={false} bind:value={restoreCode} disabled={busy} />
          </FormGroup>
        {/if}
        {#if source === 'vault'}
          <FormGroup id="backup-expect" label={t(M['ui.backup.expect'])}>
            <Input type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" interaction={false} bind:value={expectHead} disabled={busy} />
          </FormGroup>
        {/if}
        {#if wantsCode || asks.includes('other_computer') || backup.restore.result?.problem === 'other_computer'}
          <Checkbox id="backup-retired" label={t(M['ui.backup.retired'])} bind:checked={retired} disabled={busy} interaction={false} />
        {/if}
        {#if source === 'vault' && (asks.includes('newer_missing') || asks.includes('head_unverified') || backup.restore.result?.problem === 'head_unverified')}
          <Checkbox id="backup-accept" label={t(M['ui.backup.accept'])} bind:checked={accepted} disabled={busy} interaction={false} />
        {/if}
        <Button type="submit" variant="secondary" size="sm" disabled={busy || backup.running}>{t(M['ui.backup.restore'])}</Button>
      </Form>
    {/if}
    {@render refusal('restore')}
  </ServiceSection>

  <p role="status" aria-live="polite">{message}</p>
</div>

<ConfirmDialog
  open={disconnecting}
  title={t(M['ui.backup.account_disconnect_confirm'])}
  confirmLabel={t(M['ui.backup.account_disconnect_do'])}
  loading={busy}
  message={disconnection}
  onconfirm={disconnect}
  oncancel={() => {
    disconnecting = false;
  }}
/>

<ConfirmDialog
  open={confirming}
  title={t(M['ui.backup.restore_confirm'])}
  confirmLabel={t(M['ui.backup.restore_do'])}
  destructive
  loading={busy}
  message={confirmation}
  onconfirm={restore}
  oncancel={() => {
    confirming = false;
  }}
/>


<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-backup-settings__root {
    display: grid;
    gap: var(--smrt-spacing-lg);
  }
  .smrt-backup-settings__root dl {
    display: grid;
    gap: var(--smrt-spacing-xs);
  }
  .smrt-backup-settings__root dd {
    margin: 0;
    margin-block-end: var(--smrt-spacing-sm);
  }
  .smrt-backup-settings__recovery {
    overflow-wrap: anywhere;
    user-select: all;
  }
}

@layer smrt.theme {
  .smrt-backup-settings__root dt {
    font-weight: var(--smrt-typography-weight-medium);
  }
  .smrt-backup-settings__recovery {
    font-size: var(--smrt-typography-title-large-size);
  }
}
</style>
