<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { AgentUIComponentRegistry, AgentUISlots } from '../../ui.js';
import { M } from '../i18n.js';
import AgentAdminPanel from './AgentAdminPanel.svelte';

const { t } = useI18n();

export interface Props {
  /** The registry to look up components from */
  registry: AgentUIComponentRegistry;
  /** The agent class name (e.g., 'Praeco') */
  agentClass: string;
  /** UI slots declared by the agent */
  slots: AgentUISlots;
  /** Config data for each slot (keyed by slotId) */
  configs: Record<string, unknown>;
  /** Callback when a slot config is saved */
  onSave?: (slotId: string, config: unknown) => Promise<void>;
  /** Whether all panels are read-only */
  readonly?: boolean;
  /** File-based configs for each slot */
  fileConfigs?: Record<string, unknown>;
  /** Database configs for each slot */
  dbConfigs?: Record<string, unknown>;
}

const {
  registry,
  agentClass,
  slots,
  configs,
  onSave,
  readonly = false,
  fileConfigs = {},
  dbConfigs = {},
}: Props = $props();

// Sort slots by order, then by label
const sortedSlots = $derived(
  Object.entries(slots).sort(([, a], [, b]) => {
    const orderA = a.order ?? 99;
    const orderB = b.order ?? 99;
    if (orderA !== orderB) return orderA - orderB;
    return a.label.localeCompare(b.label);
  }),
);

let activeSlotId = $state<string | null>(null);
let tablistEl: HTMLElement | null = $state(null);

// Initialize active slot to first sorted slot
$effect(() => {
  if (activeSlotId === null && sortedSlots.length > 0) {
    activeSlotId = sortedSlots[0][0];
  }
});

function handleSlotClick(slotId: string) {
  activeSlotId = slotId;
}

/**
 * Handle keyboard navigation for accessibility
 */
function handleKeydown(event: KeyboardEvent, currentSlotId: string) {
  const enabledSlots = sortedSlots;
  const currentIndex = enabledSlots.findIndex(([id]) => id === currentSlotId);

  if (currentIndex === -1) return;

  let nextIndex: number | null = null;

  switch (event.key) {
    case 'ArrowRight':
      event.preventDefault();
      nextIndex = (currentIndex + 1) % enabledSlots.length;
      break;
    case 'ArrowLeft':
      event.preventDefault();
      nextIndex =
        (currentIndex - 1 + enabledSlots.length) % enabledSlots.length;
      break;
    case 'Home':
      event.preventDefault();
      nextIndex = 0;
      break;
    case 'End':
      event.preventDefault();
      nextIndex = enabledSlots.length - 1;
      break;
  }

  if (nextIndex !== null && nextIndex !== currentIndex) {
    const [nextSlotId] = enabledSlots[nextIndex];
    activeSlotId = nextSlotId;
    // Focus the next tab after DOM update
    requestAnimationFrame(() => {
      const tabButton = tablistEl?.querySelector(
        `[data-tab-id="${CSS.escape(nextSlotId)}"]`,
      ) as HTMLElement;
      tabButton?.focus();
    });
  }
}

async function handleSave(config: unknown) {
  if (activeSlotId && onSave) {
    await onSave(activeSlotId, config);
  }
}
</script>

<div class="smrt-agent-admin-tabs__root" data-smrt-component="AgentAdminTabs">
	<div class="smrt-agent-admin-tabs__nav" data-smrt-part="list" role="tablist" aria-label={t(M['ui.agent_admin_tabs.tablist_label'])} bind:this={tablistEl}>
		{#each sortedSlots as [slotId, slot]}
			<!-- raw-primitive-allow: tab control in a hand-rolled ARIA tablist with roving tabindex and bind:this keyboard navigation, driving externally-rendered aria-controls panels; this is a tab role (not a standard action button) and adopting the Tabs primitive would require restructuring the slot/panel wiring -->
			<button
				class="smrt-agent-admin-tabs__tab" data-smrt-part="tab"
				class:smrt-agent-admin-tabs__active={activeSlotId === slotId}
				role="tab"
				aria-selected={activeSlotId === slotId}
				aria-controls="panel-{slotId}"
				id="tab-{slotId}"
				data-tab-id={slotId}
				tabindex={activeSlotId === slotId ? 0 : -1}
				onclick={() => handleSlotClick(slotId)}
				onkeydown={(e) => handleKeydown(e, slotId)}
			>
				{#if slot.icon}
					<span class="smrt-agent-admin-tabs__icon" data-smrt-part="icon" aria-hidden="true">{slot.icon}</span>
				{/if}
				<span class="smrt-agent-admin-tabs__label" data-smrt-part="label">{slot.label}</span>
			</button>
		{/each}
	</div>

	<div class="smrt-agent-admin-tabs__content" data-smrt-part="body">
		{#if activeSlotId && slots[activeSlotId]}
			{@const activeSlot = slots[activeSlotId]}
			<div
				id="panel-{activeSlotId}"
				class="smrt-agent-admin-tabs__panel" data-smrt-part="panel"
				role="tabpanel"
				aria-labelledby="tab-{activeSlotId}"
			>
				{#if activeSlot.description}
					<p class="smrt-agent-admin-tabs__description" data-smrt-part="description">{activeSlot.description}</p>
				{/if}

				<AgentAdminPanel
					{registry}
					{agentClass}
					slotId={activeSlotId}
					slot={activeSlot}
					config={configs[activeSlotId] ?? {}}
					onSave={handleSave}
					{readonly}
					fileConfig={fileConfigs[activeSlotId]}
					dbConfig={dbConfigs[activeSlotId]}
				/>
			</div>
		{:else}
			<div class="smrt-agent-admin-tabs__empty" data-smrt-part="empty">
				<p>{t(M['ui.agent_admin_tabs.no_slots'])}</p>
			</div>
		{/if}
	</div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-agent-admin-tabs__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-agent-admin-tabs__root :global(input), .smrt-agent-admin-tabs__root :global(select), .smrt-agent-admin-tabs__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-agent-admin-tabs__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-agent-admin-tabs__root {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .smrt-agent-admin-tabs__nav {
    display: flex;
    gap: 0.25rem;
    padding-bottom: 0;
  }
  .smrt-agent-admin-tabs__tab {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    cursor: pointer;
    margin-bottom: -1px;
  }
  .smrt-agent-admin-tabs__tab:disabled {
    cursor: not-allowed;
  }
  .smrt-agent-admin-tabs__label {
    white-space: nowrap;
  }
  .smrt-agent-admin-tabs__content {
    min-height: 300px;
  }
  .smrt-agent-admin-tabs__description {
    margin: 0 0 1rem 0;
    padding: 0.75rem 1rem;
  }
  .smrt-agent-admin-tabs__empty {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 200px;
  }
  .smrt-agent-admin-tabs__empty p {
    margin: 0;
  }
}

@layer smrt.theme {
  .smrt-agent-admin-tabs__nav {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-agent-admin-tabs__tab {
    border: none;
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-medium, 500);
    border-bottom: 2px solid transparent;
    transition:
			color var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease),
			border-color var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-agent-admin-tabs__tab:hover:not(:disabled) {
    color: var(--smrt-color-on-surface);
  }
  .smrt-agent-admin-tabs__tab.smrt-agent-admin-tabs__active {
    color: var(--smrt-color-primary);
    border-bottom-color: var(--smrt-color-primary);
  }
  .smrt-agent-admin-tabs__tab:disabled {
    opacity: 0.38;
  }
  .smrt-agent-admin-tabs__tab:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
  }
  .smrt-agent-admin-tabs__icon {
    font-size: var(--smrt-typography-title-medium-size, 1rem);
    opacity: 0.8;
  }
  .smrt-agent-admin-tabs__panel {
    animation: fadeIn var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease-out);
  }
  @keyframes fadeIn {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-agent-admin-tabs__panel {
      animation: none;
    }
  }
  .smrt-agent-admin-tabs__description {
    background: var(--smrt-color-primary-container);
    border-left: 3px solid var(--smrt-color-primary);
    border-radius: 0 var(--smrt-radius-md) var(--smrt-radius-md) 0;
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-agent-admin-tabs__empty {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-medium-size, 0.9375rem);
  }
}

</style>
