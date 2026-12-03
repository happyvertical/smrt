<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { AgentUIComponentRegistry, AgentUISlots } from '../../ui.js';
import { M } from '../i18n.js';
import AgentAdminTabs from './AgentAdminTabs.svelte';

const { t } = useI18n();

/**
 * Serialized agent data passed from server
 * (Agent instances can't be passed directly to client)
 */
interface AgentData {
  id: string;
  name?: string;
  /** Agent class name (e.g., 'Praeco') - determined from _meta_type or explicit */
  agentClass: string;
  /** UI slots for this agent */
  slots: AgentUISlots;
}

export interface Props {
  /** The registry to look up components from */
  registry: AgentUIComponentRegistry;
  /** List of agents to display (serialized data, not instances) */
  agents: AgentData[];
  /** Config data for each agent and slot: agentId -> slotId -> config */
  configs: Record<string, Record<string, unknown>>;
  /** Callback when a config is saved */
  onSave?: (agentId: string, slotId: string, config: unknown) => Promise<void>;
  /** Whether all panels are read-only */
  readonly?: boolean;
  /** File configs: agentId -> slotId -> config */
  fileConfigs?: Record<string, Record<string, unknown>>;
  /** Database configs: agentId -> slotId -> config */
  dbConfigs?: Record<string, Record<string, unknown>>;
}

const {
  registry,
  agents,
  configs,
  onSave,
  readonly = false,
  fileConfigs = {},
  dbConfigs = {},
}: Props = $props();

// Stable per-instance id base so multiple shells don't collide on tab/panel ids.
const idBase = $props.id();

let activeAgentId = $state<string | null>(null);
let tablistEl: HTMLElement | null = $state(null);

// Initialize to first agent
$effect(() => {
  if (activeAgentId === null && agents.length > 0) {
    activeAgentId = agents[0].id;
  }
});

const activeAgent = $derived(agents.find((a) => a.id === activeAgentId));

function handleAgentClick(agentId: string) {
  activeAgentId = agentId;
}

/**
 * Roving-tabindex keyboard navigation for the agent switcher (C8). The list is
 * a vertical tablist, so Up/Down move between agents (plus Home/End); mirrors
 * the horizontal pattern in AgentAdminTabs.
 */
function handleAgentKeydown(event: KeyboardEvent, currentAgentId: string) {
  const currentIndex = agents.findIndex((a) => a.id === currentAgentId);
  if (currentIndex === -1) return;

  let nextIndex: number | null = null;
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowRight':
      event.preventDefault();
      nextIndex = (currentIndex + 1) % agents.length;
      break;
    case 'ArrowUp':
    case 'ArrowLeft':
      event.preventDefault();
      nextIndex = (currentIndex - 1 + agents.length) % agents.length;
      break;
    case 'Home':
      event.preventDefault();
      nextIndex = 0;
      break;
    case 'End':
      event.preventDefault();
      nextIndex = agents.length - 1;
      break;
  }

  if (nextIndex !== null && nextIndex !== currentIndex) {
    const nextAgentId = agents[nextIndex].id;
    activeAgentId = nextAgentId;
    // Focus the newly-selected tab after the DOM updates.
    requestAnimationFrame(() => {
      const tabButton = tablistEl?.querySelector(
        `[data-agent-id="${CSS.escape(nextAgentId)}"]`,
      ) as HTMLElement | null;
      tabButton?.focus();
    });
  }
}

async function handleSave(slotId: string, config: unknown) {
  if (activeAgentId && onSave) {
    await onSave(activeAgentId, slotId, config);
  }
}
</script>

<div class="smrt-agent-settings-shell__root" class:smrt-agent-settings-shell__single-agent={agents.length === 1} data-smrt-component="AgentSettingsShell">
	{#if agents.length > 1}
		<aside class="smrt-agent-settings-shell__sidebar" data-smrt-part="panel">
			<h3 class="smrt-agent-settings-shell__sidebar-title" data-smrt-part="title" id="{idBase}-agents-title">{t(M["agents.interface.agents"])}</h3>
			<div
				class="smrt-agent-settings-shell__list" data-smrt-part="list"
				role="tablist"
				aria-orientation="vertical"
				aria-labelledby="{idBase}-agents-title"
				bind:this={tablistEl}
			>
				{#each agents as agent}
					<!-- raw-primitive-allow: tab control in a hand-rolled ARIA tablist with roving tabindex and bind:this keyboard navigation, driving an externally-rendered aria-controls panel; this is a tab role (not a standard action button) and adopting the Tabs primitive would require restructuring the agent/panel wiring -->
					<button
						class="smrt-agent-settings-shell__tab" data-smrt-part="tab"
						class:smrt-agent-settings-shell__active={activeAgentId === agent.id}
						role="tab"
						aria-selected={activeAgentId === agent.id}
						aria-controls="{idBase}-panel"
						id="{idBase}-tab-{agent.id}"
						data-agent-id={agent.id}
						tabindex={activeAgentId === agent.id ? 0 : -1}
						onclick={() => handleAgentClick(agent.id)}
						onkeydown={(e) => handleAgentKeydown(e, agent.id)}
					>
						<span class="smrt-agent-settings-shell__agent-class" data-smrt-part="title">{agent.agentClass}</span>
						{#if agent.name}
							<span class="smrt-agent-settings-shell__agent-name" data-smrt-part="meta">{agent.name}</span>
						{/if}
					</button>
				{/each}
			</div>
		</aside>
	{/if}

	<main
		class="smrt-agent-settings-shell__content" data-smrt-part="body"
		id="{idBase}-panel"
		role={agents.length > 1 ? 'tabpanel' : undefined}
		aria-labelledby={agents.length > 1 && activeAgentId
			? `${idBase}-tab-${activeAgentId}`
			: undefined}
	>
		{#if activeAgent}
			<header class="smrt-agent-settings-shell__header" data-smrt-part="header">
				<h2 class="smrt-agent-settings-shell__title" data-smrt-part="title">{activeAgent.agentClass}</h2>
				{#if activeAgent.name}
					<p class="smrt-agent-settings-shell__subtitle" data-smrt-part="meta">{activeAgent.name}</p>
				{/if}
			</header>

			<AgentAdminTabs
				{registry}
				agentClass={activeAgent.agentClass}
				slots={activeAgent.slots}
				configs={configs[activeAgent.id] ?? {}}
				onSave={handleSave}
				{readonly}
				fileConfigs={fileConfigs[activeAgent.id]}
				dbConfigs={dbConfigs[activeAgent.id]}
			/>
		{:else if agents.length === 0}
			<div class="smrt-agent-settings-shell__empty" data-smrt-part="empty">
				<div class="smrt-agent-settings-shell__empty-icon" data-smrt-part="icon">🤖</div>
				<p class="smrt-agent-settings-shell__empty-message" data-smrt-part="message">{t(M['ui.agent_settings_shell.no_agents_message'])}</p>
				<p class="smrt-agent-settings-shell__empty-hint" data-smrt-part="description">
					{t(M['ui.agent_settings_shell.no_agents_hint'])}
				</p>
			</div>
		{/if}
	</main>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-agent-settings-shell__root { min-inline-size: 0; overflow-wrap: anywhere; }
  .smrt-agent-settings-shell__root :global(input), .smrt-agent-settings-shell__root :global(select), .smrt-agent-settings-shell__root :global(textarea) { max-inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }
  .smrt-agent-settings-shell__root :global(button) { white-space: normal; overflow-wrap: anywhere; }

  .smrt-agent-settings-shell__root {
    display: grid;
    grid-template-columns: 220px 1fr;
    gap: 1.5rem;
    min-height: 400px;
  }
  .smrt-agent-settings-shell__root.smrt-agent-settings-shell__single-agent {
    grid-template-columns: 1fr;
  }
  .smrt-agent-settings-shell__sidebar {
    padding: var(--smrt-spacing-4, 1rem);
  }
  .smrt-agent-settings-shell__sidebar-title {
    margin: 0 0 0.75rem 0;
    padding: 0 0.5rem 0.75rem;
  }
  .smrt-agent-settings-shell__list {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-agent-settings-shell__tab {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.125rem;
    padding: 0.625rem 0.75rem;
    cursor: pointer;
    width: 100%;
  }
  .smrt-agent-settings-shell__content {
    min-width: 0;
  }
  .smrt-agent-settings-shell__header {
    margin-bottom: 1.5rem;
    padding-bottom: 1rem;
  }
  .smrt-agent-settings-shell__title {
    margin: 0;
  }
  .smrt-agent-settings-shell__subtitle {
    margin: 0.25rem 0 0;
  }
  .smrt-agent-settings-shell__empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 4rem 2rem;
    min-height: 300px;
  }
  .smrt-agent-settings-shell__empty-icon {
    margin-bottom: 1rem;
  }
  .smrt-agent-settings-shell__empty-message {
    margin: 0 0 0.5rem 0;
  }
  .smrt-agent-settings-shell__empty-hint {
    margin: 0;
    max-width: 400px;
  }
}

@layer smrt.theme {
  .smrt-agent-settings-shell__sidebar {
    background: var(--smrt-color-surface-container-low);
    border-radius: var(--smrt-radius-medium);
    border: var(--smrt-hairline);
  }
  .smrt-agent-settings-shell__sidebar-title {
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    text-transform: uppercase;
    letter-spacing: var(--smrt-typography-label-medium-tracking, 0.05em);
    color: var(--smrt-color-on-surface-variant);
    border-bottom: var(--smrt-hairline);
  }
  .smrt-agent-settings-shell__tab {
    border: none;
    background: transparent;
    border-radius: var(--smrt-radius-md);
    text-align: start;
    transition:
			background-color var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease),
			color var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-agent-settings-shell__tab:hover {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-agent-settings-shell__tab.smrt-agent-settings-shell__active {
    background: var(--smrt-color-primary);
  }
  .smrt-agent-settings-shell__tab.smrt-agent-settings-shell__active .smrt-agent-settings-shell__agent-class,
  .smrt-agent-settings-shell__tab.smrt-agent-settings-shell__active .smrt-agent-settings-shell__agent-name {
    color: var(--smrt-color-on-primary, white);
  }
  .smrt-agent-settings-shell__agent-class {
    font-size: var(--smrt-typography-title-small-size, 0.875rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-surface);
  }
  .smrt-agent-settings-shell__agent-name {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-agent-settings-shell__header {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-agent-settings-shell__title {
    font-size: var(--smrt-typography-headline-medium-size, 1.5rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    color: var(--smrt-color-on-surface);
  }
  .smrt-agent-settings-shell__subtitle {
    font-size: var(--smrt-typography-body-medium-size, 0.9375rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-agent-settings-shell__empty {
    text-align: center;
    background: var(--smrt-color-surface-variant);
    border: 1px dashed var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-md);
  }
  .smrt-agent-settings-shell__empty-icon {
    font-size: var(--smrt-typography-display-medium-size, 3rem);
    opacity: 0.5;
  }
  .smrt-agent-settings-shell__empty-message {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-agent-settings-shell__empty-hint {
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
