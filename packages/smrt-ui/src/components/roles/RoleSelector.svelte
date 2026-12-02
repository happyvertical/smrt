<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

/**
 * RoleSelector — a trigger button and a single-select listbox of roles.
 *
 * Implements keyboard support per the WAI-ARIA listbox pattern, mirroring the
 * roving-focus approach in `ui/Dropdown.svelte`: the trigger opens on
 * ArrowDown/ArrowUp/Enter/Space; the open list moves focus onto the selected
 * (or first) option; ArrowUp/Down/Home/End move roving focus; Enter/Space pick
 * the focused option; Escape closes and refocuses the trigger; Tab closes.
 * Click-outside also dismisses.
 */

import type { Role } from '@happyvertical/smrt-types';
import { tick } from 'svelte';

export interface Props {
  /** The available roles to choose from. */
  roles: Role[];
  /** The currently selected role ID. */
  value?: string | null;
  /** Fired when a role is selected, passed the role ID. */
  onchange: (roleId: string) => void;
  /** Blocks opening the role list. */
  disabled?: boolean;
  /** Placeholder text shown when no role is selected. */
  placeholder?: string;
  /** Shows role descriptions in the dropdown options. */
  showDescription?: boolean;
}

const {
  roles,
  value = null,
  onchange,
  disabled = false,
  placeholder: providedPlaceholder,
  showDescription = false,
}: Props = $props();

const placeholder = $derived(
  providedPlaceholder ?? t('ui.role_selector.placeholder'),
);

let open = $state(false);
let wrapEl = $state<HTMLElement | null>(null);
let triggerEl = $state<HTMLButtonElement | null>(null);
let optionEls = $state<Array<HTMLButtonElement | null>>([]);
const selectedRole = $derived(roles.find((r) => r.id === value));

async function openList() {
  if (disabled || roles.length === 0) return;
  open = true;
  await tick();
  // Focus the selected option if there is one, otherwise the first.
  const selectedIndex = roles.findIndex((r) => r.id === value);
  const target = selectedIndex >= 0 ? selectedIndex : 0;
  optionEls[target]?.focus();
}

function closeList(refocus = true) {
  open = false;
  if (refocus) triggerEl?.focus();
}

function handleSelect(roleId: string) {
  onchange(roleId);
  closeList();
}

function focusByOffset(offset: number) {
  if (roles.length === 0) return;
  const current = optionEls.indexOf(
    document.activeElement as HTMLButtonElement | null,
  );
  const from = current < 0 ? 0 : current;
  const next = (from + offset + roles.length) % roles.length;
  optionEls[next]?.focus();
}

function onTriggerKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openList();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    openList();
  }
}

function onListKeydown(e: KeyboardEvent) {
  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      focusByOffset(1);
      break;
    case 'ArrowUp':
      e.preventDefault();
      focusByOffset(-1);
      break;
    case 'Home':
      e.preventDefault();
      optionEls[0]?.focus();
      break;
    case 'End':
      e.preventDefault();
      optionEls[roles.length - 1]?.focus();
      break;
    case 'Escape':
      e.preventDefault();
      closeList();
      break;
    case 'Tab':
      closeList(false);
      break;
  }
}

// Dismiss on outside click while open.
$effect(() => {
  if (!open) return;
  const onDocPointer = (event: MouseEvent) => {
    if (wrapEl && !wrapEl.contains(event.target as Node)) closeList(false);
  };
  document.addEventListener('click', onDocPointer, true);
  return () => document.removeEventListener('click', onDocPointer, true);
});
</script>

<div class="smrt-role-selector__root" class:smrt-role-selector__disabled={disabled} bind:this={wrapEl} data-smrt-component="RoleSelector">
  <button
    bind:this={triggerEl}
    type="button"
    class="smrt-role-selector__trigger"
    data-smrt-part="trigger"
    class:smrt-role-selector__open={open}
    onclick={() => (open ? closeList(false) : openList())}
    onkeydown={onTriggerKeydown}
    {disabled}
    aria-haspopup="listbox"
    aria-expanded={open}
  >
    {#if selectedRole}
      <span class="smrt-role-selector__selected" data-smrt-part="value">
        <span class="smrt-role-selector__role-name" data-smrt-part="label">{selectedRole.name}</span>
        {#if selectedRole.isSystem}
          <span class="smrt-role-selector__system-badge" data-smrt-part="badge">{t('ui.role_selector.system')}</span>
        {/if}
      </span>
    {:else}
      <span class="smrt-role-selector__placeholder" data-smrt-part="label">{placeholder}</span>
    {/if}
    <svg class="smrt-role-selector__chevron" data-smrt-part="icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path
        fill-rule="evenodd"
        d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
        clip-rule="evenodd"
      />
    </svg>
  </button>

  {#if open}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="smrt-role-selector__dropdown"
      data-smrt-part="panel"
      role="listbox"
      tabindex={-1}
      aria-label={placeholder}
      onkeydown={onListKeydown}
    >
      {#each roles as role, i (role.id)}
        <button
          bind:this={optionEls[i]}
          type="button"
          class="smrt-role-selector__option"
          data-smrt-part="option"
          class:smrt-role-selector__selected={role.id === value}
          onclick={() => handleSelect(role.id!)}
          role="option"
          tabindex={-1}
          aria-selected={role.id === value}
        >
          <div class="smrt-role-selector__option-content" data-smrt-part="body">
            <span class="smrt-role-selector__role-name" data-smrt-part="label">{role.name}</span>
            {#if role.isSystem}
              <span class="smrt-role-selector__system-badge" data-smrt-part="badge">{t('ui.role_selector.system')}</span>
            {/if}
          </div>
          {#if showDescription && role.description}
            <span class="smrt-role-selector__description" data-smrt-part="description">{role.description}</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-role-selector__root {
    position: relative;
    width: 100%;
  }
  .smrt-role-selector__trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 0.5rem 0.75rem;
    cursor: pointer;
  }
  .smrt-role-selector__trigger:disabled {
    cursor: not-allowed;
  }
  .smrt-role-selector__selected {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-role-selector__chevron {
    width: 1.25rem;
    height: 1.25rem;
  }
  .smrt-role-selector__dropdown {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    margin-top: 0.25rem;
    z-index: var(--smrt-z-index-dropdown, 1000);
    max-height: 15rem;
    overflow-y: auto;
  }
  .smrt-role-selector__option {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    width: 100%;
    padding: 0.5rem 0.75rem;
    cursor: pointer;
  }
  .smrt-role-selector__option-content {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .smrt-role-selector__system-badge {
    padding: 0.125rem 0.375rem;
  }
}

@layer smrt.theme {
  .smrt-role-selector__root.smrt-role-selector__disabled {
    opacity: 0.6;
  }
  .smrt-role-selector__trigger {
    background: var(--smrt-color-surface, white);
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-small, 0.375rem);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    text-align: left;
  }
  .smrt-role-selector__trigger:focus-visible {
    outline: none;
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
  }
  .smrt-role-selector__trigger.smrt-role-selector__open {
    border-color: var(--smrt-color-primary);
  }
  .smrt-role-selector__trigger:disabled {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-role-selector__placeholder {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-role-selector__chevron {
    color: var(--smrt-color-on-surface-variant);
    transition: transform var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-role-selector__trigger.smrt-role-selector__open .smrt-role-selector__chevron {
    transform: rotate(180deg);
  }
  .smrt-role-selector__dropdown {
    background: var(--smrt-color-surface, white);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small, 0.375rem);
    box-shadow: var(--smrt-elevation-2, 0 4px 6px -1px rgba(0, 0, 0, 0.1));
  }
  .smrt-role-selector__option {
    background: none;
    border: none;
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    text-align: left;
  }
  .smrt-role-selector__option:hover {
    background: var(--smrt-color-surface-container-high);
  }
  /* Keyboard focus needs its own indicator: the hover background alone is a
  ~1.1:1 change against the list surface in every preset, which is invisible
  and fails WCAG 2.4.11. Inset so it is not clipped by the list's overflow
  (#2322). */
  .smrt-role-selector__option:focus-visible {
    background: var(--smrt-color-surface-container-high);
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: calc(var(--smrt-focus-ring-width) * -1);
  }
  .smrt-role-selector__option.smrt-role-selector__selected {
    background: var(--smrt-color-primary-container);
  }
  .smrt-role-selector__role-name {
    font-weight: var(--smrt-typography-weight-medium, 500);
    color: var(--smrt-color-on-surface);
    text-transform: capitalize;
  }
  .smrt-role-selector__system-badge {
    font-size: var(--smrt-typography-label-small-size, 0.625rem);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    border-radius: var(--smrt-radius-full);
    text-transform: uppercase;
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-role-selector__description {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
