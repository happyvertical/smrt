<script lang="ts">
import {
  AttentionCount,
  AttentionItemCard,
  AttentionQueue,
} from '@happyvertical/smrt-attention/svelte';
import { Card } from '@happyvertical/smrt-ui';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import { M as ShellM } from '../../i18n/messages.js';
import type { PageProps } from './$types';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

let { data }: PageProps = $props();
const attention = $derived(data.attention);
</script>

<svelte:head><title>{shellT(ShellM['app_shell.attention.title'])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellAttention">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>
        {shellT(ShellM['app_shell.attention.title'])}
        {#if attention?.ok && attention.count > 0}
          <span class="smrt-attention-page__count"><AttentionCount count={attention.count} /></span>
        {/if}
      </h1>
      <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.attention.intro'])}</p>
    </div>
  </header>
  {#if !attention?.ok}
    <Alert variant="warning" class="smrt-app-shell__notice">
      <span data-smrt-part="status">
        {shellT(ShellM['app_shell.attention.unavailable'])}
      </span>
    </Alert>
  {:else}
    <AttentionQueue items={attention.items} label={shellT(ShellM['app_shell.attention.title'])}>
      {#snippet item(entry)}
        <Card padding="sm" data-smrt-part="panel">
          <AttentionItemCard item={entry}>
            <p class="smrt-app-shell__sub">
              {entry.data.kind === 'approval'
                ? shellT(ShellM['app_shell.attention.kind_approval'])
                : shellT(ShellM['app_shell.attention.kind_change'])}
            </p>
          </AttentionItemCard>
        </Card>
      {/snippet}
      {#snippet empty()}
        <div data-smrt-part="empty">
          <EmptyState
            description={shellT(ShellM['app_shell.attention.empty'])}
            icon={null}
            size="sm"
          />
        </div>
      {/snippet}
    </AttentionQueue>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  :global([data-smrt-component='AttentionQueue']) {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  :global([data-smrt-component='AttentionItemCard'] h3) {
    margin: 0;
  }
  .smrt-attention-page__count {
    display: inline-grid;
    place-items: center;
    min-inline-size: 1.75rem;
    padding-inline: 0.4rem;
  }
}

@layer smrt.theme {
  :global([data-smrt-component='AttentionItemCard'] h3) {
    font-size: 1rem;
  }
  .smrt-attention-page__count {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-app-shell-action, var(--smrt-color-primary));
    color: var(--smrt-color-on-primary);
    font-size: 0.875rem;
    vertical-align: middle;
  }
}
</style>
