<script lang="ts">
  import { AppShell } from '@happyvertical/smrt-svelte/app';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { page } from '$app/state';
  import type { ComponentProps } from 'svelte';
  import { M } from './i18n/cookbook.js';

  let shell: ComponentProps<typeof AppShell> = $props();
  const { t } = useI18n();

  // The owner's attention count, from the layout. Nothing is drawn for anyone
  // who is not the owner; the badge is hidden at zero and while the queue
  // could not be read (the page itself says so: a count is never guessed).
  const attention = $derived(
    ((page.data ?? {}) as { attention?: { ok: boolean; count?: number } | null })
      .attention,
  );
  /** Documents are taken in on the computer, not on a paired phone. */
  const onPhone = $derived(!!(page.data as { phonePages?: unknown })?.phonePages);
  const count = $derived(attention?.ok ? (attention.count ?? 0) : 0);
  const label = $derived(t(M['cookbook.attention.nav_count'], { count }));
  const nav = $derived(
    attention
      ? [
          ...(shell.nav ?? []),
          ...(onPhone
            ? []
            : [
                {
                  id: 'intake',
                  href: '/intake',
                  label: t(M['cookbook.intake.nav']),
                  icon: 'fileText',
                },
              ]),
          {
            id: 'attention',
            href: '/attention',
            label: t(M['cookbook.attention.nav']),
            icon: 'clipboard',
            ...(count > 0
              ? {
                  badge: count > 99 ? '99+' : count,
                  badgeLabel: label,
                  attention: label,
                }
              : {}),
          },
        ]
      : shell.nav,
  );

  // The desktop window can keep its opening size in `svh` after it is resized,
  // which leaves the frame short. The measured height is always the real one.
  let height = $state<number>();
</script>

<svelte:window bind:innerHeight={height} />


<!-- The app owns this navigation and chrome. Recipe entries supply the starting sections. -->
<div style:display="contents" style:--smrt-admin-shell-block-size={height ? `${height}px` : undefined}>
  <AppShell {...shell} {nav} navMode="sections-with-items" />
</div>
