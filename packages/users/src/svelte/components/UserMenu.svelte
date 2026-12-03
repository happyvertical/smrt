<script lang="ts">
/**
 * UserMenu - User profile menu dropdown
 * refactored for Material 3
 *
 * Accessibility (WAI-ARIA menu-button pattern):
 * - Proper ARIA attributes for menu state
 * - Roving tabindex over the menu items
 * - Arrow Up/Down, Home/End to move between items; Escape closes + refocuses
 *   the trigger; Tab closes; click-outside dismisses
 * - Focus management (first item focused on open, trigger refocused on close)
 */

import type { Profile } from '@happyvertical/smrt-profiles';
import { ripple } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { tick } from 'svelte';
import { M } from '../i18n.js';

const { t } = useI18n();

/** Props for the UserMenu component */
export interface Props {
  /** Full SMRT profile object */
  profile?: Profile;
  /** Simple user object (used when profile is not available) */
  user?: { name: string; email?: string };
  /** URL for sign out */
  signoutUrl?: string;
  /** URL for profile page */
  profileUrl?: string;
  /** URL for settings page */
  settingsUrl?: string;
  /** Accessible label for the menu button */
  'aria-label'?: string;
}

const {
  profile,
  user,
  signoutUrl = '/auth/signout',
  profileUrl = '/profile',
  settingsUrl = '/settings',
  'aria-label': ariaLabel,
}: Props = $props();

const displayName = $derived(
  profile?.name ?? user?.name ?? t(M['users.user_menu.user']),
);
const userEmail = $derived(profile?.email ?? user?.email);

let open = $state(false);
let triggerButton: HTMLButtonElement;
let itemEls = $state<Array<HTMLAnchorElement | null>>([]);
const instanceId = $props.id();
const menuId = `user-menu-${instanceId}`;

/** Focus a menu item by index, wrapping out-of-range values. */
function focusItem(index: number) {
  const items = itemEls.filter((el): el is HTMLAnchorElement => el != null);
  if (items.length === 0) return;
  const wrapped = (index + items.length) % items.length;
  items[wrapped]?.focus();
}

async function openMenu(focusLast = false) {
  open = true;
  await tick();
  focusItem(focusLast ? -1 : 0);
}

function toggle() {
  if (open) {
    close();
  } else {
    void openMenu();
  }
}

function close(refocusTrigger = true) {
  if (open) {
    open = false;
    if (refocusTrigger) {
      // Return focus to trigger button
      triggerButton?.focus();
    }
  }
}

/** Roving-focus navigation inside the open menu. */
function handleMenuKeydown(event: KeyboardEvent) {
  const items = itemEls.filter((el): el is HTMLAnchorElement => el != null);
  // `document.activeElement` is `Element | null`; the cast satisfies indexOf's
  // arg type (reference comparison is null-safe — a null active element yields
  // -1). Kept as indexOf (not findIndex) so the biome formatter can't rewrite it.
  const current = items.indexOf(document.activeElement as HTMLAnchorElement);

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusItem(current + 1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusItem(current - 1);
      break;
    case 'Home':
      event.preventDefault();
      focusItem(0);
      break;
    case 'End':
      event.preventDefault();
      focusItem(-1);
      break;
    case 'Escape':
      event.preventDefault();
      close();
      break;
    case 'Tab':
      // Let focus leave naturally but collapse the menu.
      close(false);
      break;
  }
}

/** Open the menu from the trigger via keyboard (ArrowDown/Up/Enter/Space). */
function handleTriggerKeydown(event: KeyboardEvent) {
  if (open) return;
  if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    void openMenu();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    void openMenu(true);
  }
}

/**
 * Handle window-level Escape so it works even if focus has left the menu.
 */
function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open) {
    event.preventDefault();
    close();
  }
}

/**
 * Handle click outside to close menu
 */
function handleClickOutside(event: MouseEvent) {
  const target = event.target as Node;
  const menu = document.getElementById(menuId);
  if (menu && !menu.contains(target) && !triggerButton.contains(target)) {
    close(false);
  }
}

/**
 * Get initials from name
 */
function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}
</script>

<svelte:window onclick={handleClickOutside} onkeydown={handleKeydown} />

<div class="smrt-user-menu__root" id={menuId} data-smrt-component="UserMenu">
  <!-- raw-primitive-allow: WAI-ARIA menu-button trigger with bind:this focus management, aria-haspopup/aria-expanded/aria-controls and roving-tabindex keyboard nav; structural menu button no primitive owns -->
  <button
    bind:this={triggerButton}
    id="{menuId}-trigger"
    class="smrt-user-menu__trigger" data-smrt-part="trigger"
    onclick={toggle}
    onkeydown={handleTriggerKeydown}
    type="button"
    use:ripple
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? `${menuId}-dropdown` : undefined}
    aria-label={ariaLabel ?? t(M['users.user_menu.label'])}
  >
    <span class="smrt-user-menu__avatar" data-smrt-part="icon" aria-hidden="true">
      {getInitials(displayName)}
    </span>
    <span class="smrt-user-menu__user-name" data-smrt-part="title">{displayName}</span>
    <svg class="smrt-user-menu__chevron" data-smrt-part="indicator" class:smrt-user-menu__open={open} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path fill-rule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clip-rule="evenodd" />
    </svg>
  </button>

  {#if open}
    <div
      id="{menuId}-dropdown"
      class="smrt-user-menu__dropdown" data-smrt-part="panel"
      role="menu"
      tabindex={-1}
      aria-orientation="vertical"
      aria-labelledby="{menuId}-trigger"
      onkeydown={handleMenuKeydown}
    >
      {#if userEmail}
        <div class="smrt-user-menu__info" data-smrt-part="meta" role="none">
          <span class="smrt-user-menu__info-name" data-smrt-part="label">{displayName}</span>
          <span class="smrt-user-menu__info-email" data-smrt-part="meta">{userEmail}</span>
        </div>
        <hr class="smrt-user-menu__divider" data-smrt-part="marker" />
      {/if}

      <a
        bind:this={itemEls[0]}
        href={profileUrl}
        class="smrt-user-menu__item" data-smrt-part="item"
        onclick={() => close(false)}
        use:ripple
        role="menuitem"
        tabindex="-1"
      >
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M10 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clip-rule="evenodd" />
        </svg>
        {t(M['users.user_menu.profile'])}
      </a>
      <a
        bind:this={itemEls[1]}
        href={settingsUrl}
        class="smrt-user-menu__item" data-smrt-part="item"
        onclick={() => close(false)}
        use:ripple
        role="menuitem"
        tabindex="-1"
      >
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z" clip-rule="evenodd" />
        </svg>
        {t(M['users.user_menu.settings'])}
      </a>
      <hr class="smrt-user-menu__divider" data-smrt-part="marker" />
      <a
        bind:this={itemEls[2]}
        href={signoutUrl}
        class="smrt-user-menu__item smrt-user-menu__danger" data-smrt-part="item"
        onclick={() => close(false)}
        use:ripple
        role="menuitem"
        tabindex="-1"
      >
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fill-rule="evenodd" d="M3 3a1 1 0 00-1 1v12a1 1 0 102 0V4a1 1 0 00-1-1zm10.293 9.293a1 1 0 001.414 1.414l3-3a1 1 0 000-1.414l-3-3a1 1 0 10-1.414 1.414L14.586 9H7a1 1 0 100 2h7.586l-1.293 1.293z" clip-rule="evenodd" />
        </svg>
        {t(M['users.user_menu.sign_out'])}
      </a>
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-user-menu__root {
    position: relative;
    display: inline-block;
    max-inline-size: 100%;
  }
  .smrt-user-menu__trigger {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
    position: relative;
    max-inline-size: 100%;
    overflow-wrap: anywhere;
  }
  .smrt-user-menu__avatar {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
  }
  .smrt-user-menu__chevron {
    width: 18px;
    height: 18px;
  }
  .smrt-user-menu__dropdown {
    position: absolute;
    top: 100%;
    inset-inline-end: 0;
    margin-top: var(--smrt-spacing-1);
    min-inline-size: min(200px, calc(100vw - 2rem));
    inline-size: max-content;
    max-inline-size: min(320px, calc(100vw - 2rem));
    overflow-wrap: anywhere;
    z-index: var(--smrt-z-index-dropdown, 1000);
    padding: var(--smrt-spacing-1) 0;
    overflow: hidden;
  }
  .smrt-user-menu__item {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-3);
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
    position: relative;
    overflow: hidden;
  }
  .smrt-user-menu__item svg {
    width: 18px;
    height: 18px;
  }
  .smrt-user-menu__info {
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
  }
  .smrt-user-menu__divider {
    margin: var(--smrt-spacing-1) 0;
  }
  .smrt-user-menu__chevron.smrt-user-menu__open {
    transform: rotate(180deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-user-menu__chevron.smrt-user-menu__open {
      transform: none;
    }
  }
}

@layer smrt.theme {
  .smrt-user-menu__trigger {
    background: transparent;
    border: none;
    border-radius: var(--smrt-radius-2xl);
    transition: background-color var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, ease);
    color: var(--smrt-color-on-surface);
  }
  .smrt-user-menu__trigger:hover {
    background-color: var(--smrt-color-surface-container-high);
  }
  .smrt-user-menu__avatar {
    border-radius: var(--smrt-radius-full, 50%);
    background-color: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    font: var(--smrt-typography-label-large-font);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-user-menu__user-name {
    font: var(--smrt-typography-label-large-font);
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-user-menu__chevron {
    transition: transform var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, cubic-bezier(0.2, 0, 0, 1));
    opacity: 0.7;
  }
  .smrt-user-menu__dropdown {
    background-color: var(--smrt-color-surface-container);
    border-radius: var(--smrt-radius-medium);
    box-shadow: var(--smrt-elevation-2);
  }
  .smrt-user-menu__item {
    font: var(--smrt-typography-body-medium-font);
    color: var(--smrt-color-on-surface);
    text-decoration: none;
    transition: background-color var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, ease);
  }
  .smrt-user-menu__item:hover {
    background-color: var(--smrt-color-surface-container-highest);
  }
  .smrt-user-menu__item svg {
    opacity: 0.7;
  }
  .smrt-user-menu__item.smrt-user-menu__danger {
    color: var(--smrt-color-error);
  }
  .smrt-user-menu__info-name {
    font: var(--smrt-typography-body-medium-font);
    font-weight: var(--smrt-typography-weight-medium, 500);
    color: var(--smrt-color-on-surface);
  }
  .smrt-user-menu__info-email {
    font: var(--smrt-typography-body-small-font);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-user-menu__trigger:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-user-menu__item:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: -2px;
  }
  .smrt-user-menu__divider {
    border: none;
    border-top: var(--smrt-hairline);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-user-menu__trigger,
    .smrt-user-menu__chevron,
    .smrt-user-menu__item {
      transition: none;
    }
  }
}

</style>