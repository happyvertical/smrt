<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { DEPENDS } from '#lib/ui/events.js';
import { invalidate } from '$app/navigation';
import type { LimitNoticeDetail } from '../../engine/index.ts';

/** What a cap or limit refused lately (#5198), as the layout loaded it. */
interface Notice {
  kind: 'cap' | 'route' | 'period';
  cap?: string;
  message: string;
  detail?: LimitNoticeDetail;
  count: number;
  lastAt: string;
}

let { notices = [] }: { notices?: readonly Notice[] } = $props();
let failed = $state(false);

const title = (n: Notice) =>
  n.kind === 'route'
    ? shellT(
        ShellM[
          'app_shell.limit_notices.requests_to_your_app_are_being_limited'
        ],
      )
    : n.kind === 'period'
      ? shellT(
          ShellM['app_shell.limit_notices.your_plans_request_limit_is_used_up'],
        )
      : shellT(ShellM['app_shell.limit_notices.your_app_reached_a_limit']);

function detail(n: Notice) {
  if (!n.detail) return n.message;
  if (n.detail.reason === 'guest_rate')
    return shellT(ShellM['app_shell.limit.guest_rate_detail']);
  const { used, limit, resetsAt } = n.detail;
  const numbers = new Intl.NumberFormat(shellI18n.locale);
  const counts = { used: numbers.format(used), limit: numbers.format(limit) };
  if (!resetsAt)
    return shellT(ShellM['app_shell.limit.period_rolling_detail'], counts);
  const date = new Intl.DateTimeFormat(shellI18n.locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(resetsAt));
  return shellT(ShellM['app_shell.limit.period_renewal_detail'], {
    ...counts,
    date,
  });
}

async function dismiss() {
  failed = false;
  try {
    const r = await fetch('/api/shell/limit-notices', { method: 'DELETE' });
    if (!r.ok) throw new Error(String(r.status));
    await invalidate(DEPENDS.shell);
  } catch {
    failed = true;
  }
}
</script>

{#if notices.length > 0}
  <section class="smrt-limit-notices__root" role="status" aria-live="polite" data-testid="limit-notices" data-smrt-component="LimitNotices">
    {#each notices as n (n.kind + (n.cap ?? ''))}
      <p class="smrt-limit-notices__item" data-kind={n.kind}>
        <strong>{title(n)}.</strong>
        {detail(n)}
        <span class="smrt-limit-notices__count">{shellT(ShellM[n.count===1?'app_shell.limit.refused_one':'app_shell.limit.refused_other'],{count:new Intl.NumberFormat(shellI18n.locale).format(n.count)})}</span>
      </p>
    {/each}
    <button type="button" class="smrt-limit-notices__dismiss" onclick={dismiss}>{shellT(ShellM["app_shell.limit_notices.dismiss"])}</button>
    {#if failed}<span class="smrt-limit-notices__failed">{shellT(ShellM["app_shell.limit_notices.could_not_dismiss_try_again"])}</span>{/if}
  </section>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-limit-notices__root {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
    padding: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-md, 0.75rem);
    margin-block-end: var(--smrt-spacing-md, 0.75rem);
  }
  .smrt-limit-notices__item {
    margin: 0;
    flex: 1 1 20rem;
  }
}

@layer smrt.theme {
  .smrt-limit-notices__root {
    border: thin solid var(--smrt-color-warning);
    border-radius: var(--smrt-radius-md, 0.5rem);
  }
  .smrt-limit-notices__count,
  .smrt-limit-notices__failed {
    color: var(--smrt-color-on-surface-variant, inherit);
  }
}
</style>
