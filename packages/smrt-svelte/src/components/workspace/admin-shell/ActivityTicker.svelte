<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../../i18n/strings.workspace.js';
import type { ShellActivity } from './types.js';

interface Props {
  /** Authenticated app-owned activities; this component never fetches process data. */
  activities: ReadonlyArray<ShellActivity>;
  /** Active statuses to display; defaults to running only. Terminal work is never active. */
  statuses?: ReadonlyArray<'queued' | 'running'>;
  /** Accessible region name. */
  label?: string;
  /** Message shown when no activities are running. */
  emptyLabel?: string;
}
let { activities, statuses = ['running'], label, emptyLabel }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
let paused = $state(false);
const running = $derived(
  activities.filter(
    (activity) =>
      (activity.status === 'queued' || activity.status === 'running') &&
      statuses.includes(activity.status),
  ),
);
const multiple = $derived(running.length > 1);
function progress(activity: ShellActivity): string {
  return activity.status === 'running' &&
    typeof activity.progress === 'number' &&
    Number.isFinite(activity.progress) &&
    activity.progress >= 0 &&
    activity.progress <= 100
    ? ` · ${new Intl.NumberFormat(i18n.locale, { style: 'percent', maximumFractionDigits: 0 }).format(activity.progress / 100)}`
    : '';
}
function activityLabel(activity: ShellActivity): string {
  return activity.status === 'queued'
    ? `${t(M['ui.activity_ticker.queued'])} · ${activity.label}`
    : activity.label;
}
</script>

<div class="smrt-activity-ticker-shell" data-smrt-component="ActivityTicker">
<div class="smrt-activity-ticker" class:smrt-activity-ticker__multiple={multiple} class:smrt-activity-ticker__paused={paused} role="region" aria-label={label ?? t(M['ui.activity_ticker.label'])} style:--smrt-activity-ticker-duration={`${Math.max(20, running.length * 10)}s`} data-smrt-part="body">
  {#if running.length === 0}
    <span class="smrt-activity-ticker__empty" data-smrt-part="empty">{emptyLabel ?? t(M['ui.activity_ticker.empty'])}</span>
  {:else}
    <ul class="smrt-activity-ticker__accessible" data-smrt-part="list">
      {#each running as activity (activity.id)}<li>{activityLabel(activity)}{progress(activity)}</li>{/each}
    </ul>
    <div class="smrt-activity-ticker__track" aria-hidden="true" data-smrt-part="body">
      <span class="smrt-activity-ticker__group" data-smrt-part="group">
        {#each running as activity (activity.id)}<span>{activityLabel(activity)}{progress(activity)}</span>{/each}
      </span>
      {#if multiple}
        <span class="smrt-activity-ticker__group smrt-activity-ticker__copy" data-smrt-part="group">
          {#each running as activity (activity.id)}<span>{activityLabel(activity)}{progress(activity)}</span>{/each}
        </span>
      {/if}
    </div>
  {/if}
</div>
{#if multiple}
  <span class="smrt-activity-ticker__control" data-smrt-part="actions">
    <Button variant="ghost" size="sm" aria-label={t(paused ? M['ui.activity_ticker.resume'] : M['ui.activity_ticker.pause'])} title={t(paused ? M['ui.activity_ticker.resume'] : M['ui.activity_ticker.pause'])} onclick={() => paused = !paused}>
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
        {#if paused}<path d="M4 2v12l10-6z" />{:else}<path d="M3 2h4v12H3zM9 2h4v12H9z" />{/if}
      </svg>
    </Button>
  </span>
{/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-activity-ticker-shell {
    display:flex;
    align-items:center;
    flex:1;
    min-width:0;
    gap:var(--smrt-spacing-2);
  }
  .smrt-activity-ticker {
    flex:1;
    min-width:0;
    overflow:hidden;
    white-space:nowrap;
  }
  .smrt-activity-ticker__track {
    display:flex;
    width:max-content;
  }
  .smrt-activity-ticker__group {
    display:flex;
    gap:var(--smrt-spacing-6);
    flex-shrink:0;
  }
  .smrt-activity-ticker__multiple .smrt-activity-ticker__group {
    padding-inline-end:var(--smrt-spacing-6);
  }
  .smrt-activity-ticker__accessible {
    position:absolute;
    width:1px;
    height:1px;
    padding:0;
    margin:-1px;
    overflow:hidden;
    clip-path:inset(50%);
    white-space:normal;
  }
  @media (prefers-reduced-motion:reduce) {
    .smrt-activity-ticker {
      overflow-x:auto;
    }
    .smrt-activity-ticker__copy, .smrt-activity-ticker__control {
      display:none;
    }
  }
}

@layer smrt.theme {
  .smrt-activity-ticker {
    color:var(--smrt-color-on-surface-variant);
    font-size:var(--smrt-typography-body-small-size);
  }
  .smrt-activity-ticker__multiple .smrt-activity-ticker__track {
    animation:smrt-activity-scroll var(--smrt-activity-ticker-duration) linear infinite;
  }
  .smrt-activity-ticker.smrt-activity-ticker__paused .smrt-activity-ticker__track,
  .smrt-activity-ticker:hover .smrt-activity-ticker__track,
  .smrt-activity-ticker-shell:focus-within .smrt-activity-ticker__track {
    animation-play-state:paused;
  }
  @keyframes smrt-activity-scroll {
    to {
      transform:translateX(-50%);
    }
  }
  @media (prefers-reduced-motion:reduce) {
    .smrt-activity-ticker__multiple .smrt-activity-ticker__track {
      animation:none;
    }
  }
}
</style>
