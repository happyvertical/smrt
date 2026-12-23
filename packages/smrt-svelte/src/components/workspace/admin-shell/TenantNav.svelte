<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { tryGetThemeContext } from '@happyvertical/smrt-ui/themes';
import { Button } from '@happyvertical/smrt-ui/ui';
import { type Component, onMount } from 'svelte';
import { fly } from 'svelte/transition';
import { M } from '../../../i18n/strings.workspace.js';
import { burnOut } from './burn-out.js';
import { flipRow } from './motion.js';
import ShellSectionIcon from './ShellSectionIcon.svelte';
import {
  SHELL_DEFAULT_SECTION_ICON,
  SHELL_PLACEHOLDER_ICON,
} from './shell-icons.js';
import { shellTargetAction, tryUseShellTargets } from './targets.js';
import type {
  ShellNavGroup,
  ShellNavItem,
  ShellNavItemAction,
  ShellSidebarPresentation,
} from './types.js';

const target = shellTargetAction(tryUseShellTargets());
const DEFAULT_ACTION_ICON = 'settings';

interface Props {
  /** Navigation items with href, label, icon, and optional children. */
  items?: ShellNavItem[];
  /** Labelled, collapsible navigation groups, rendered after flat items. */
  groups?: ShellNavGroup[];
  /** Accessible name for this navigation landmark. */
  'aria-label'?: string;
  /** Target density; omit to inherit the theme density. */
  density?: 'comfortable' | 'touch';
  /** Current URL to highlight the active navigation link. */
  currentHref?: string;
  /** Component used to render icon names as SVG or custom icons. */
  iconComponent?: Component<{ name: string; size?: number }>;
  /** Hide labels and show only icons in a compact layout. */
  collapsed?: boolean;
  /** Called when the user clicks a navigation link. */
  onNavigate?: () => void;
  /**
   * `'items'` (default) lists every group's entries. `'sections'` shows only
   * the sections. `'sections-with-items'` also shows entries when expanded.
   * Section links go to the section's own page
   * (`ShellNavGroup.href`, else `sectionHref(id)`, else its first entry).
   */
  navMode?: 'items' | 'sections' | 'sections-with-items';
  /** Section page for groups without an `href` (e.g. user-created ones). */
  sectionHref?: (sectionId: string) => string | undefined;
  /**
   * Sidebar visual presentation (`'contextual-tree'` section tree vs `'palette'`
   * compact tool grid + stacked context layers). Default `'contextual-tree'`.
   */
  navPresentation?: ShellSidebarPresentation;
}

let {
  items = [],
  groups = [],
  'aria-label': ariaLabel,
  density,
  currentHref = '',
  iconComponent: IconComponent,
  collapsed = false,
  onNavigate,
  navMode = 'items',
  sectionHref,
  navPresentation = 'contextual-tree',
}: Props = $props();
const { t } = useI18n();
const theme = tryGetThemeContext();
const classicComfortable = $derived(
  !collapsed &&
    theme?.state.comfortableControls === 'classic' &&
    density !== 'touch' &&
    (theme.state.config.density ?? 'comfortable') === 'comfortable',
);
const navUid = $props.id();
let ready = $state(false);
onMount(() => {
  ready = true;
});

/** Track per-layer collapsed overrides in `'palette'` mode (default open). */
let collapsedLayers = $state<Record<string, boolean>>({});

function isLayerExpanded(id: string, defaultExpanded = true): boolean {
  return collapsedLayers[id] ?? defaultExpanded;
}

function toggleLayerExpanded(id: string, defaultExpanded = true): void {
  collapsedLayers = {
    ...collapsedLayers,
    [id]: !isLayerExpanded(id, defaultExpanded),
  };
}

function reveal() {
  const reduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const canAnimate =
    typeof Element !== 'undefined' &&
    typeof Element.prototype.animate === 'function';
  return { x: 12, duration: ready && !reduced && canAnimate ? 260 : 0 };
}

function matches(href: string, exact = false): boolean {
  if (!href) return false;
  if (exact) return currentHref === href;
  return href === currentHref || currentHref.startsWith(`${href}/`);
}

/** Longest matching href across every link in this nav (#4499). */
const bestMatch = $derived.by(() => {
  let best = -1;
  const consider = (href?: string, exact = false) => {
    if (href && matches(href, exact) && href.length > best) best = href.length;
  };
  const walk = (entries: ShellNavItem[]) => {
    for (const item of entries) {
      consider(item.href, item.exact);
      if (item.action?.href) consider(item.action.href);
      if (item.children) walk(item.children);
    }
  };
  walk(items);
  for (const group of groups) {
    if (navPresentation === 'palette' || navMode !== 'items') {
      consider(group.href ?? sectionHref?.(groupId(group)));
    }
    if (group.action?.href) consider(group.action.href);
    walk(group.items);
  }
  return best;
});

function isActive(item: {
  href?: string;
  current?: boolean;
  exact?: boolean;
}): boolean {
  if (item.current !== undefined) return item.current;
  if (!item.href) return false;
  return (
    matches(item.href, item.exact) &&
    (item.exact
      ? currentHref.length === item.href.length
      : item.href.length === bestMatch)
  );
}

/** Plain prefix match, used for "contains current" parent state. */
function isLooseActive(item: ShellNavItem): boolean {
  return item.current ?? matches(item.href, item.exact);
}

/** True when the item, any child, or its action link is the current page. */
function isItemCurrent(item: ShellNavItem): boolean {
  return (
    isLooseActive(item) ||
    !!item.children?.some((child) => isLooseActive(child)) ||
    (!!item.action?.href && matches(item.action.href))
  );
}

function isGroupCurrent(group: ShellNavGroup): boolean {
  return group.items.some(isItemCurrent);
}

function groupId(group: ShellNavGroup): string {
  return group.id ?? group.heading;
}

function groupHref(group: ShellNavGroup): string | undefined {
  return group.href ?? sectionHref?.(groupId(group)) ?? group.items[0]?.href;
}

/** A section is current on its own page or on any of its entries' pages. */
function isSectionCurrent(group: ShellNavGroup): boolean {
  if (group.current !== undefined) return group.current;
  const href = groupHref(group);
  return (!!href && matches(href)) || isGroupCurrent(group);
}

function showAction(
  action: ShellNavItemAction | undefined,
  sectionCurrent: boolean,
): boolean {
  if (collapsed || !action) return false;
  return action.visibility !== 'active' || sectionCurrent;
}

function isVisibleActive(item: ShellNavItem): boolean {
  if (isActive(item)) return true;
  return collapsed && isItemCurrent(item);
}

function handleItemClick(
  item: { onclick?: (event: MouseEvent) => void },
  event: MouseEvent,
): void {
  item.onclick?.(event);
  if (!event.defaultPrevented) onNavigate?.();
}

function handleActionClick(
  action: ShellNavItemAction,
  event: MouseEvent,
): void {
  event.stopPropagation();
  action.onclick?.(event);
  if (action.href && !event.defaultPrevented) onNavigate?.();
}

interface PaletteToolItem extends ShellNavItem {
  sectionCurrent?: boolean;
}

/** Primary destination buttons for the top tool grid in `'palette'` presentation. */
const paletteTools = $derived.by((): PaletteToolItem[] => {
  if (navPresentation !== 'palette') return [];
  const out: PaletteToolItem[] = [];
  const seenHrefs = new Set<string>();
  for (const item of items) {
    out.push(item);
    seenHrefs.add(item.href);
  }
  for (const group of groups) {
    if (group.kind === 'layer') continue;
    const href = group.href ?? sectionHref?.(groupId(group));
    if (!href || seenHrefs.has(href)) continue;
    seenHrefs.add(href);
    const hasAttention = group.items.some((entry) => Boolean(entry.attention));
    out.push({
      id: groupId(group),
      href,
      label: group.heading,
      icon: group.icon ?? SHELL_DEFAULT_SECTION_ICON,
      badge: group.badge,
      badgeLabel: group.badgeLabel,
      tone: group.tone,
      ...(group.current !== undefined ? { current: group.current } : {}),
      attention: hasAttention ? true : undefined,
      sectionCurrent: isSectionCurrent(group),
    });
  }
  return out;
});

const paletteToolHrefs = $derived(
  new Set(paletteTools.map((tool) => tool.href)),
);

const paletteLayers = $derived(
  groups.filter((group) => group.items.length > 0),
);

const paletteRootItems = $derived(
  navPresentation === 'palette'
    ? items.filter((item) =>
        Boolean(
          item.children?.length ||
            item.action ||
            item.kind === 'project' ||
            item.kind === 'context',
        ),
      )
    : [],
);

function hasSubLayerContent(item: ShellNavItem): boolean {
  return Boolean(
    item.kind === 'project' ||
      item.kind === 'context' ||
      (navPresentation === 'palette' && item.children?.length),
  );
}

function sectionAriaCurrent(
  group: ShellNavGroup,
  href: string,
  current: boolean,
): 'page' | 'true' | undefined {
  if (group.current === false) return undefined;
  return href === currentHref ? 'page' : current ? 'true' : undefined;
}

/** Accessible label of an item's attention dot, or null when it has none. */
function attentionLabel(item: ShellNavItem): string | null {
  if (!item.attention) return null;
  return typeof item.attention === 'string' && item.attention.trim()
    ? item.attention.trim()
    : t(M['ui.tenant_nav.needs_attention']);
}

function fallbackIcon(label: string): string {
  return label.trim().charAt(0).toLocaleUpperCase() || '?';
}

function layerPanelId(id: string): string {
  return `${navUid}-layer-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}
</script>

{#snippet glyph(name: string, size: number)}
  {#if IconComponent}
    <IconComponent {name} {size} />
  {:else}
    <ShellSectionIcon {name} {size} />
  {/if}
{/snippet}

{#snippet attention(item: ShellNavItem)}
  {@const label = attentionLabel(item)}
  {#if label}
    <span
      class="smrt-tenant-nav__attention"
      data-attention
      aria-hidden="true" data-smrt-part="indicator"
    ></span>
    <span class="smrt-tenant-nav__sr-only" data-smrt-part="label">({label})</span>
  {/if}
{/snippet}

{#snippet navAction(action: ShellNavItemAction | undefined, sectionCurrent: boolean)}
  {#if action && showAction(action, sectionCurrent)}
    {@const hasBadge = action.badge !== null && action.badge !== undefined}
    {#if action.href}
      <a
        href={action.href}
        class="smrt-tenant-nav__action"
        class:smrt-tenant-nav__action--badge={hasBadge}
        data-tone={action.tone}
        aria-label={action.label}
        aria-current={isActive({ href: action.href }) ? 'page' : undefined}
        title={action.label}
        onclick={(event) => handleActionClick(action, event)}
        data-smrt-part="actions"
        out:burnOut={{ duration: 420 }}
      >
        {#if action.icon || !hasBadge}
          <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
            {@render glyph(action.icon ?? DEFAULT_ACTION_ICON, hasBadge ? 14 : 16)}
          </span>
        {/if}
        {#if hasBadge}
          <small class="smrt-tenant-nav__action-badge" data-smrt-part="badge">{action.badge}</small>
        {/if}
      </a>
    {:else}
      <span class="smrt-tenant-nav__action-wrap" out:burnOut={{ duration: 420 }}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          labelWhitespace="trim"
          class={hasBadge
            ? 'smrt-tenant-nav__action smrt-tenant-nav__action--badge'
            : 'smrt-tenant-nav__action'}
          data-tone={action.tone}
          aria-label={action.label}
          title={action.label}
          onclick={(event) => handleActionClick(action, event)}
          data-smrt-part="actions"
        >
          {#if action.icon || !hasBadge}
            <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
              {@render glyph(action.icon ?? DEFAULT_ACTION_ICON, hasBadge ? 14 : 16)}
            </span>
          {/if}
          {#if hasBadge}
            <small class="smrt-tenant-nav__action-badge" data-smrt-part="badge">{action.badge}</small>
          {/if}
        </Button>
      </span>
    {/if}
  {/if}
{/snippet}

{#snippet childLink(child: ShellNavItem, withPart: boolean)}
  <a
    href={child.href}
    aria-current={isActive(child) ? 'page' : undefined}
    title={child.description}
    data-nav-kind={child.kind}
    onclick={(event) => handleItemClick(child, event)}
    data-smrt-part={withPart ? 'link' : undefined}
  >
    {#if child.icon}
      <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
        {@render glyph(child.icon, 16)}
      </span>
    {/if}
    <span>{child.label}</span>
    {#if child.status}
      <span class="smrt-tenant-nav__status" data-tone={child.tone} data-smrt-part="status">{child.status}</span>
    {/if}
    {#if child.badge !== null && child.badge !== undefined}
      <small data-tone={child.tone}>{child.badge}</small>
    {/if}
    {@render attention(child)}
  </a>
{/snippet}

{#snippet itemChildren(entries: ShellNavItem[])}
  <div class="smrt-tenant-nav__children" data-smrt-part="list">
    {#each entries as child (`${child.id ?? child.href}::${child.label}`)}
      {#if child.action && !collapsed}
        <div class="smrt-tenant-nav__row smrt-tenant-nav__child-row" data-smrt-part="row">
          {@render childLink(child, true)}
          {@render navAction(child.action, isItemCurrent(child))}
        </div>
      {:else}
        {@render childLink(child, false)}
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet layerHeadContent(group: ShellNavGroup)}
  {#if group.icon}
    <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
      <ShellSectionIcon
        name={group.icon}
        size={16}
        iconComponent={IconComponent}
      />
    </span>
  {/if}
  <span class="smrt-tenant-nav__layer-title">{group.heading}</span>
  {#if group.status}
    <span class="smrt-tenant-nav__status" data-tone={group.tone} data-smrt-part="status">{group.status}</span>
  {/if}
  {#if group.badge !== null && group.badge !== undefined}
    <small data-tone={group.tone}>{group.badge}</small>
  {/if}
{/snippet}

{#snippet navItems(entries: ShellNavItem[], groupCurrent?: boolean)}
  {#each entries as item (item.id ?? item.href)}
    {@const sectionCurrent = groupCurrent ?? isItemCurrent(item)}
    {@const subLayer = hasSubLayerContent(item) && !collapsed}
    {@const subLayerId = layerPanelId(item.id ?? item.href)}
    {@const subLayerOpen = subLayer ? isLayerExpanded(item.id ?? item.href, false) : true}
    <div
      class="smrt-tenant-nav__section"
      class:smrt-tenant-nav__sublayer={subLayer}
      data-nav-kind={item.kind}
      in:fly={reveal()}
      out:burnOut={{ duration: 420 }}
      animate:flipRow
      data-smrt-part="section"
    >
      <div class="smrt-tenant-nav__row" data-smrt-part="row">
      <a
        use:target={item.id ?? item.href}
        href={item.href}
        class:smrt-tenant-nav__link--visible-active={isVisibleActive(item)}
        aria-current={isActive(item) ? 'page' : undefined}
        title={collapsed ? item.label : item.description}
        data-nav-kind={item.kind}
        onclick={(event) => handleItemClick(item, event)}
        data-smrt-part="link"
      >
        {#if item.icon}
          <span class="smrt-tenant-nav__icon smrt-tenant-nav__item-glyph" aria-hidden="true" data-smrt-part="icon">
            {@render glyph(item.icon, collapsed ? 22 : 20)}
          </span>
        {:else if collapsed}
          <span
            class="smrt-tenant-nav__icon smrt-tenant-nav__icon--placeholder"
            aria-hidden="true" data-smrt-part="icon"
          >
            <ShellSectionIcon name={SHELL_PLACEHOLDER_ICON} size={22} />
          </span>
        {/if}
        {#if collapsed}
          <span class="smrt-tenant-nav__sr-only" data-smrt-part="label">{item.label}</span>
        {:else}
          <strong>{item.label}</strong>
          {#if item.status}
            <span class="smrt-tenant-nav__status" data-tone={item.tone} data-smrt-part="status">{item.status}</span>
          {/if}
          {#if item.badge !== null && item.badge !== undefined}
            <small data-tone={item.tone}>{item.badge}</small>
          {/if}
        {/if}
        {@render attention(item)}
      </a>
      {@render navAction(item.action, sectionCurrent)}
      {#if subLayer && item.children?.length}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          labelWhitespace="trim"
          class="smrt-tenant-nav__layer-toggle"
          aria-expanded={subLayerOpen}
          aria-controls={subLayerId}
          aria-label={subLayerOpen
            ? t(M['ui.tenant_nav.collapse_layer'], { label: item.label })
            : t(M['ui.tenant_nav.expand_layer'], { label: item.label })}
          onclick={() => toggleLayerExpanded(item.id ?? item.href, false)}
        >
          <span class="smrt-tenant-nav__chevron" data-expanded={subLayerOpen ? '' : undefined} aria-hidden="true">
            <ShellSectionIcon name="chevronRight" size={14} />
          </span>
        </Button>
      {/if}
      </div>
      {#if item.children?.length && !collapsed && (!subLayer || subLayerOpen)}
        <div id={subLayer ? subLayerId : undefined}>
          {@render itemChildren(item.children)}
        </div>
      {/if}
    </div>
  {/each}
{/snippet}

<nav
  class="smrt-tenant-nav"
  data-density={density}
  data-nav-presentation={navPresentation}
  class:smrt-tenant-nav--collapsed={collapsed}
  class:smrt-tenant-nav--classic-comfortable={classicComfortable}
  class:smrt-tenant-nav--palette={navPresentation === 'palette'}
  aria-label={ariaLabel || t(M['ui.tenant_nav.tenant_navigation'])} data-smrt-component="TenantNav"
>
  {#if navPresentation === 'palette'}
    {#if paletteTools.length > 0}
      <div
        class="smrt-tenant-nav__palette-tools"
        role="group"
        aria-label={t(M['ui.tenant_nav.tools_label'])}
        data-smrt-part="tools"
      >
        <div class="smrt-tenant-nav__palette-grid" data-smrt-part="list">
          {#each paletteTools as tool (tool.id ?? tool.href)}
            {@const toolExact =
              tool.current !== undefined ? tool.current : isActive(tool)}
            {@const toolSectionActive =
              tool.current !== undefined
                ? tool.current
                : Boolean(tool.sectionCurrent) || isItemCurrent(tool)}
            <a
              use:target={tool.id ?? tool.href}
              href={tool.href}
              class="smrt-tenant-nav__tool"
              class:smrt-tenant-nav__link--visible-active={toolExact || toolSectionActive}
              aria-current={toolExact ? 'page' : toolSectionActive ? 'true' : undefined}
              title={tool.badgeLabel ? `${tool.label} (${tool.badgeLabel})` : tool.label}
              onclick={(event) => handleItemClick(tool, event)}
              data-smrt-part="link"
            >
              <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
                {#if tool.icon}
                  {@render glyph(tool.icon, 22)}
                {:else}
                  <ShellSectionIcon name={SHELL_PLACEHOLDER_ICON} size={22} />
                {/if}
              </span>
              <span class="smrt-tenant-nav__sr-only" data-smrt-part="label">
                {tool.label}
                {#if tool.badgeLabel} ({tool.badgeLabel}){/if}
              </span>
              {#if tool.badge !== null && tool.badge !== undefined}
                <small class="smrt-tenant-nav__tool-badge" data-tone={tool.tone} out:burnOut={{ duration: 420 }}>{tool.badge}</small>
              {/if}
              {@render attention(tool)}
            </a>
          {/each}
        </div>
      </div>
    {/if}

    {#if paletteLayers.length > 0 || (paletteRootItems.length > 0 && !collapsed)}
      <div
        class="smrt-tenant-nav__layers"
        role="group"
        aria-label={t(M['ui.tenant_nav.layers_label'])}
        data-smrt-part="layers"
      >
        {#if paletteRootItems.length > 0 && !collapsed}
          <div class="smrt-tenant-nav__layer-items" data-smrt-part="list">
            {@render navItems(paletteRootItems)}
          </div>
        {/if}
        {#each paletteLayers as group (groupId(group))}
          {@const gid = groupId(group)}
          {@const href = groupHref(group)}
          {@const current = isSectionCurrent(group)}
          {@const expanded = isLayerExpanded(gid, group.expanded ?? true)}
          {@const bodyId = layerPanelId(gid)}
          {#if collapsed}
            {#if href && (group.kind === 'layer' || !paletteToolHrefs.has(href))}
              <a
                use:target={gid}
                {href}
                class="smrt-tenant-nav__layer-rail-link"
                class:smrt-tenant-nav__link--visible-active={current}
                aria-current={sectionAriaCurrent(group, href, current)}
                title={group.heading}
                onclick={onNavigate}
                data-smrt-part="link"
              >
                <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
                  <ShellSectionIcon
                    name={group.icon ?? SHELL_DEFAULT_SECTION_ICON}
                    size={22}
                    iconComponent={IconComponent}
                  />
                </span>
                <span class="smrt-tenant-nav__sr-only" data-smrt-part="label">{group.heading}</span>
              </a>
            {/if}
          {:else}
            <div
              class="smrt-tenant-nav__layer"
              role="group"
              data-nav-section={gid}
              data-layer-kind={group.kind ?? 'section'}
              aria-label={group.heading}
              data-smrt-part="group"
            >
              {#if group.showTitle !== false}
                <div class="smrt-tenant-nav__layer-head" data-smrt-part="header">
                  {#if group.items.length > 0}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      labelWhitespace="trim"
                      class="smrt-tenant-nav__layer-toggle"
                      aria-expanded={expanded}
                      aria-controls={bodyId}
                      aria-label={expanded
                        ? t(M['ui.tenant_nav.collapse_layer'], { label: group.heading })
                        : t(M['ui.tenant_nav.expand_layer'], { label: group.heading })}
                      onclick={() => toggleLayerExpanded(gid, group.expanded ?? true)}
                    >
                      <span class="smrt-tenant-nav__chevron" data-expanded={expanded ? '' : undefined} aria-hidden="true">
                        <ShellSectionIcon name="chevronRight" size={14} />
                      </span>
                    </Button>
                  {/if}
                  {#if href}
                    <a
                      use:target={gid}
                      {href}
                      class="smrt-tenant-nav__layer-link"
                      class:smrt-tenant-nav__link--visible-active={current}
                      aria-current={sectionAriaCurrent(group, href, current)}
                      onclick={onNavigate}
                      data-smrt-part="link"
                    >
                      {@render layerHeadContent(group)}
                    </a>
                  {:else}
                    <span class="smrt-tenant-nav__layer-heading">
                      {@render layerHeadContent(group)}
                    </span>
                  {/if}
                  {@render navAction(group.action, current)}
                </div>
              {/if}
              {#if (group.showTitle === false || expanded) && group.items.length > 0}
                <div class="smrt-tenant-nav__layer-items" id={group.showTitle !== false ? bodyId : undefined} data-smrt-part="list">
                  {@render navItems(group.items, current)}
                </div>
              {/if}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  {:else}
    {@render navItems(items)}
    {#each groups as group (groupId(group))}
      {#if navMode === 'sections' || navMode === 'sections-with-items'}
        {@const href = groupHref(group)}
        {@const current = isSectionCurrent(group)}
        {#if href}
          <div class="smrt-tenant-nav__section" data-nav-section={groupId(group)} in:fly={reveal()} data-smrt-part="section">
            <div class="smrt-tenant-nav__row" data-smrt-part="row">
              <a
                use:target={groupId(group)}
                {href}
                class="smrt-tenant-nav__section-link"
                class:smrt-tenant-nav__link--visible-active={current}
                aria-current={sectionAriaCurrent(group, href, current)}
                title={collapsed ? group.heading : undefined}
                onclick={onNavigate} data-smrt-part="link"
              >
                <span class="smrt-tenant-nav__icon" aria-hidden="true" data-smrt-part="icon">
                  <ShellSectionIcon
                    name={group.icon ?? SHELL_DEFAULT_SECTION_ICON}
                    size={collapsed ? 22 : 18}
                    iconComponent={IconComponent}
                  />
                </span>
                {#if collapsed}
                  <span class="smrt-tenant-nav__sr-only" data-smrt-part="label">{group.heading}</span>
                {:else}
                  <strong>{group.heading}</strong>
                  {#if group.badge !== null && group.badge !== undefined}
                    <small data-tone={group.tone}>{group.badge}</small>
                  {/if}
                {/if}
              </a>
              {@render navAction(group.action, current)}
            </div>
            {#if navMode === 'sections-with-items' && !collapsed && group.items.length}
              <div class="smrt-tenant-nav__subnav" data-smrt-part="list">
                {@render navItems(group.items, isGroupCurrent(group))}
              </div>
            {/if}
          </div>
        {/if}
      {:else if group.showTitle === false}
        <div class="smrt-tenant-nav__group smrt-tenant-nav__group--flat" role="group" aria-label={group.heading} data-smrt-part="group">
          <div class="smrt-tenant-nav__group-items" data-smrt-part="list">{@render navItems(group.items, isGroupCurrent(group))}</div>
        </div>
      {:else}
      <details class="smrt-tenant-nav__group" aria-label={group.heading} open data-smrt-part="group">
        <summary class="smrt-tenant-nav__heading" data-smrt-part="header">
          {#if collapsed}
            <span aria-hidden="true">{fallbackIcon(group.heading)}</span>
            <span class="smrt-tenant-nav__sr-only" data-smrt-part="label">{group.heading}</span>
          {:else}
            <span>{group.heading}</span>
            {#if group.status}
              <span class="smrt-tenant-nav__status" data-tone={group.tone} data-smrt-part="status">{group.status}</span>
            {/if}
            {#if group.badge !== null && group.badge !== undefined}
              <small data-tone={group.tone}>{group.badge}</small>
            {/if}
          {/if}
        </summary>
        <div class="smrt-tenant-nav__group-items" data-smrt-part="list">
          {#if group.action && !collapsed}
            <div class="smrt-tenant-nav__group-meta-row" data-smrt-part="row">
              {#if group.href}
                <a
                  href={group.href}
                  aria-current={group.href === currentHref ? 'page' : undefined}
                  onclick={onNavigate}
                  data-smrt-part="link"
                >
                  <span>{group.heading}</span>
                </a>
              {/if}
              {@render navAction(group.action, isSectionCurrent(group))}
            </div>
          {/if}
          {@render navItems(group.items, isGroupCurrent(group))}
        </div>
      </details>
      {/if}
    {/each}
  {/if}
</nav>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-tenant-nav {
    --smrt-tenant-nav-target-min: max(
      var(--smrt-control-target-min),
      var(--smrt-tenant-nav-responsive-min, 0rem)
    );
    --smrt-tenant-nav-item-size: max(
      var(--smrt-nav-item-size), var(--smrt-tenant-nav-target-min)
    );
  }
  .smrt-tenant-nav,
  .smrt-tenant-nav__section,
  .smrt-tenant-nav__children,
  .smrt-tenant-nav__group-items,
  .smrt-tenant-nav__layers,
  .smrt-tenant-nav__layer,
  .smrt-tenant-nav__layer-items {
    display: grid;
    gap: var(--smrt-spacing-1);
    min-inline-size: 0;
  }
  .smrt-tenant-nav__row,
  .smrt-tenant-nav__group-meta-row,
  .smrt-tenant-nav__layer-head {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    min-inline-size: 0;
  }
  .smrt-tenant-nav__row > a,
  .smrt-tenant-nav__group-meta-row > a:first-child,
  .smrt-tenant-nav__layer-link,
  .smrt-tenant-nav__layer-heading {
    flex: 1 1 auto;
    min-inline-size: 0;
  }
  .smrt-tenant-nav__layer-heading {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-tenant-nav__layer-title {
    flex: 1 1 auto;
    min-inline-size: 0;
  }
  .smrt-tenant-nav :global(.smrt-tenant-nav__layer-toggle) {
    flex: 0 0 auto;
    inline-size: 1.5rem;
    min-inline-size: max(1.5rem, var(--smrt-tenant-nav-responsive-min, 0rem));
    block-size: 1.5rem;
    min-block-size: max(1.5rem, var(--smrt-tenant-nav-responsive-min, 0rem));
    padding: 0;
    justify-content: center;
  }
  .smrt-tenant-nav__chevron {
    display: inline-grid;
    place-items: center;
  }
  .smrt-tenant-nav__chevron[data-expanded] {
    transform: rotate(90deg);
  }
  .smrt-tenant-nav__action-wrap {
    display: contents;
  }
  .smrt-tenant-nav a.smrt-tenant-nav__action,
  .smrt-tenant-nav :global(.smrt-tenant-nav__action) {
    flex: 0 0 auto;
    display: inline-grid;
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    inline-size: max(2rem, var(--smrt-tenant-nav-target-min));
    min-inline-size: max(2rem, var(--smrt-tenant-nav-target-min));
    block-size: max(2rem, var(--smrt-tenant-nav-target-min));
    min-block-size: max(2rem, var(--smrt-tenant-nav-target-min));
    padding: 0;
  }
  .smrt-tenant-nav a.smrt-tenant-nav__action--badge,
  .smrt-tenant-nav :global(.smrt-tenant-nav__action--badge) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--smrt-spacing-0_5);
    inline-size: auto;
    min-inline-size: max(1.75rem, var(--smrt-tenant-nav-target-min));
    block-size: max(1.625rem, var(--smrt-tenant-nav-target-min));
    min-block-size: max(1.625rem, var(--smrt-tenant-nav-target-min));
    padding-inline: var(--smrt-spacing-1_5);
  }
  .smrt-tenant-nav__heading {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-block-size: var(--smrt-tenant-nav-target-min);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
  }
  .smrt-tenant-nav__heading > span:first-child {
    flex: 1 1 auto;
    min-inline-size: 0;
  }
  .smrt-tenant-nav__group-items {
    margin-block-start: var(--smrt-spacing-1);
  }
  .smrt-tenant-nav__subnav {
    display: grid;
    gap: var(--smrt-spacing-1);
    padding-inline-start: var(--smrt-spacing-4);
  }
  /* Palette ("Tools + Layers") presentation */
  .smrt-tenant-nav__palette-tools {
    padding-block-end: var(--smrt-spacing-2);
  }
  .smrt-tenant-nav__palette-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(2.5rem, 1fr));
    gap: var(--smrt-spacing-1);
  }
  .smrt-tenant-nav--collapsed .smrt-tenant-nav__palette-grid {
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
  }
  .smrt-tenant-nav a.smrt-tenant-nav__tool {
    position: relative;
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    inline-size: 100%;
    min-inline-size: max(2.25rem, var(--smrt-tenant-nav-target-min));
    min-block-size: max(2.5rem, var(--smrt-tenant-nav-target-min));
    block-size: max(2.5rem, var(--smrt-tenant-nav-target-min));
    padding: var(--smrt-spacing-1);
  }
  .smrt-tenant-nav--collapsed a.smrt-tenant-nav__tool {
    inline-size: max(2.5rem, var(--smrt-tenant-nav-target-min));
    min-block-size: max(2.5rem, var(--smrt-tenant-nav-target-min));
    block-size: max(2.5rem, var(--smrt-tenant-nav-target-min));
  }
  .smrt-tenant-nav__tool-badge {
    position: absolute;
    inset-block-start: 0.125rem;
    inset-inline-end: 0.125rem;
    min-inline-size: 1rem;
    block-size: 1rem;
    padding-inline: var(--smrt-spacing-0_5);
    display: inline-grid;
    place-items: center;
  }
  .smrt-tenant-nav--palette .smrt-tenant-nav__tool .smrt-tenant-nav__attention {
    position: absolute;
    inset-block-start: 0.125rem;
    inset-inline-start: 0.125rem;
  }
  .smrt-tenant-nav__layers {
    padding-block-start: var(--smrt-spacing-2);
    gap: var(--smrt-spacing-2);
  }
  .smrt-tenant-nav__layer-items {
    padding-inline-start: var(--smrt-spacing-2);
  }
  .smrt-tenant-nav__status {
    flex: 0 0 auto;
    padding: 0 var(--smrt-spacing-1_5);
  }
  .smrt-tenant-nav--collapsed .smrt-tenant-nav__heading {
    display: grid;
    place-items: center;
    list-style: none;
    inline-size: var(--smrt-tenant-nav-item-size);
    block-size: var(--smrt-tenant-nav-item-size);
    padding: 0;
  }
  .smrt-tenant-nav--collapsed .smrt-tenant-nav__heading::-webkit-details-marker {
    display: none;
  }
  /* Phone rows use the touch target; comfortable density opts back out. */
  @media (max-width: 48rem) {
    .smrt-tenant-nav {
      --smrt-control-target-min: var(--smrt-touch-target-min);
    }
  }
  @media (pointer: coarse) {
    .smrt-tenant-nav {
      --smrt-tenant-nav-responsive-min: var(--smrt-compact-control-target-min);
    }
  }
  .smrt-tenant-nav[data-density='touch'] {
    --smrt-control-target-min: var(--smrt-touch-target-min);
  }
  .smrt-tenant-nav[data-density='comfortable'] {
    --smrt-control-target-min: 0px;
  }
  .smrt-tenant-nav a {
    box-sizing: border-box;
    min-block-size: var(--smrt-tenant-nav-item-size);
    display: grid;
    /* Icon, label, then one auto column per trailing mark (badge, dot). */
    grid-template-columns: auto minmax(0, 1fr);
    grid-auto-flow: column;
    grid-auto-columns: auto;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-inline-size: 0;
    padding: calc(var(--smrt-spacing-2) * var(--smrt-control-padding-scale)) var(--smrt-spacing-3);
  }
  .smrt-tenant-nav--collapsed,
  .smrt-tenant-nav--collapsed .smrt-tenant-nav__section {
    justify-items: center;
  }
  .smrt-tenant-nav--collapsed a {
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    inline-size: var(--smrt-tenant-nav-item-size);
    block-size: var(--smrt-tenant-nav-item-size);
    padding: 0;
  }
  /* One state layer for every row: a currentColor veil driven by the
  theme's hover / pressed tokens. The selected container fill and the
  start indicator below sit under it, so hover still reads on a selected
  row. */
  .smrt-tenant-nav a::after,
  .smrt-tenant-nav__heading::after {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .smrt-tenant-nav__heading {
    position: relative;
  }
  .smrt-tenant-nav a[aria-disabled='true'] {
    pointer-events: none;
  }
  .smrt-tenant-nav a[aria-current='page']::before,
  .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active::before {
    position: absolute;
    inset-block: var(--smrt-spacing-2);
    inset-inline-start: 0;
    inline-size: var(--smrt-spacing-1);
  }
  .smrt-tenant-nav__icon {
    display: inline-grid;
    place-items: center;
    inline-size: 1.25rem;
    block-size: 1.25rem;
    min-inline-size: 1.25rem;
  }
  .smrt-tenant-nav a.smrt-tenant-nav__tool .smrt-tenant-nav__icon,
  .smrt-tenant-nav a.smrt-tenant-nav__layer-rail-link .smrt-tenant-nav__icon,
  .smrt-tenant-nav--collapsed a .smrt-tenant-nav__icon {
    inline-size: 1.5rem;
    block-size: 1.5rem;
    min-inline-size: 1.5rem;
  }
  @media (pointer: fine) {
    /* Keep the existing icon column; restore the glyph inside it. */
    .smrt-tenant-nav--classic-comfortable .smrt-tenant-nav__item-glyph > :global(*),
    .smrt-tenant-nav--classic-comfortable .smrt-tenant-nav__item-glyph :global(svg) {
      inline-size: 1.125rem;
      block-size: 1.125rem;
    }
  }
  .smrt-tenant-nav strong,
  .smrt-tenant-nav span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .smrt-tenant-nav__children {
    margin-inline-start: 0;
    padding-inline-start: 0;
  }
  .smrt-tenant-nav a {
    position: relative;
  }
  .smrt-tenant-nav__attention {
    inline-size: 0.5rem;
    block-size: 0.5rem;
    justify-self: end;
  }
  /* Collapsed: the dot sits on the icon's corner. */
  .smrt-tenant-nav--collapsed .smrt-tenant-nav__attention {
    position: absolute;
    inset-block-start: 0.125rem;
    inset-inline-end: 0.125rem;
  }
  .smrt-tenant-nav__sr-only {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  a:global([data-smrt-highlighted='true']) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-color-primary);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-tenant-nav a.smrt-tenant-nav__action,
  .smrt-tenant-nav :global(.smrt-tenant-nav__action),
  .smrt-tenant-nav :global(.smrt-tenant-nav__layer-toggle) {
    color: var(--smrt-color-on-surface-variant);
    border-radius: var(--smrt-nav-item-radius-small);
  }
  .smrt-tenant-nav a.smrt-tenant-nav__action:focus-visible,
  .smrt-tenant-nav :global(.smrt-tenant-nav__action:focus-visible),
  .smrt-tenant-nav :global(.smrt-tenant-nav__layer-toggle:focus-visible) {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-tenant-nav a.smrt-tenant-nav__action--badge,
  .smrt-tenant-nav :global(.smrt-tenant-nav__action--badge) {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-fallback-floating-fill, var(--smrt-color-surface-container));
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-small-font);
  }
  .smrt-tenant-nav [data-tone='warning'].smrt-tenant-nav__action--badge,
  .smrt-tenant-nav :global([data-tone='warning'].smrt-tenant-nav__action--badge),
  .smrt-tenant-nav__status[data-tone='warning'],
  .smrt-tenant-nav__tool-badge[data-tone='warning'] {
    background: var(--smrt-color-warning-container);
    color: var(--smrt-color-on-warning-container);
  }
  .smrt-tenant-nav [data-tone='danger'].smrt-tenant-nav__action--badge,
  .smrt-tenant-nav :global([data-tone='danger'].smrt-tenant-nav__action--badge),
  .smrt-tenant-nav__status[data-tone='danger'],
  .smrt-tenant-nav__tool-badge[data-tone='danger'] {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  .smrt-tenant-nav [data-tone='success'].smrt-tenant-nav__action--badge,
  .smrt-tenant-nav :global([data-tone='success'].smrt-tenant-nav__action--badge),
  .smrt-tenant-nav__status[data-tone='success'],
  .smrt-tenant-nav__tool-badge[data-tone='success'] {
    background: var(--smrt-color-success-container);
    color: var(--smrt-color-on-success-container);
  }
  .smrt-tenant-nav__status {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-fallback-floating-fill, var(--smrt-color-surface-container));
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-small-font);
    line-height: 1.3;
  }
  .smrt-tenant-nav__chevron {
    transition: transform var(--smrt-duration-fast) var(--smrt-easing-standard);
  }
  .smrt-tenant-nav__palette-tools {
    border-block-end: var(--smrt-hairline);
  }
  .smrt-tenant-nav a.smrt-tenant-nav__tool,
  .smrt-tenant-nav a.smrt-tenant-nav__layer-rail-link,
  .smrt-tenant-nav--collapsed a {
    background: transparent;
    border-color: transparent;
    border-radius: var(--smrt-nav-item-radius);
  }
  .smrt-tenant-nav a[data-nav-kind='planning'] {
    --smrt-tenant-nav-kind-accent: var(--smrt-color-tertiary);
  }
  .smrt-tenant-nav a[data-nav-kind='discussion'] {
    --smrt-tenant-nav-kind-accent: var(--smrt-color-on-success-container);
  }
  .smrt-tenant-nav a[data-nav-kind='assistant'] {
    --smrt-tenant-nav-kind-accent: var(--smrt-color-info);
  }
  .smrt-tenant-nav a[data-nav-kind='intake'],
  .smrt-tenant-nav a[data-nav-kind='question'] {
    --smrt-tenant-nav-kind-accent: var(--smrt-color-warning);
  }
  .smrt-tenant-nav a[data-nav-kind='planning'] .smrt-tenant-nav__icon,
  .smrt-tenant-nav a[data-nav-kind='discussion'] .smrt-tenant-nav__icon,
  .smrt-tenant-nav a[data-nav-kind='assistant'] .smrt-tenant-nav__icon,
  .smrt-tenant-nav a[data-nav-kind='intake'] .smrt-tenant-nav__icon,
  .smrt-tenant-nav a[data-nav-kind='question'] .smrt-tenant-nav__icon {
    color: var(--smrt-tenant-nav-kind-accent);
  }
  .smrt-tenant-nav a[data-nav-kind='planning']:hover:not([aria-current='page']),
  .smrt-tenant-nav a[data-nav-kind='discussion']:hover:not([aria-current='page']),
  .smrt-tenant-nav a[data-nav-kind='assistant']:hover:not([aria-current='page']),
  .smrt-tenant-nav a[data-nav-kind='intake']:hover:not([aria-current='page']),
  .smrt-tenant-nav a[data-nav-kind='question']:hover:not([aria-current='page']) {
    background: color-mix(in srgb, var(--smrt-tenant-nav-kind-accent) 10%, transparent);
  }
  .smrt-tenant-nav a.smrt-tenant-nav__tool:hover:not(.smrt-tenant-nav__link--visible-active):not([aria-current]),
  .smrt-tenant-nav a.smrt-tenant-nav__layer-rail-link:hover:not(.smrt-tenant-nav__link--visible-active):not([aria-current]),
  .smrt-tenant-nav--collapsed a:hover:not(.smrt-tenant-nav__link--visible-active):not([aria-current]) {
    background: color-mix(in srgb, currentColor 6%, transparent);
  }
  .smrt-tenant-nav a.smrt-tenant-nav__tool[aria-current],
  .smrt-tenant-nav a.smrt-tenant-nav__tool.smrt-tenant-nav__link--visible-active,
  .smrt-tenant-nav a.smrt-tenant-nav__layer-rail-link[aria-current],
  .smrt-tenant-nav a.smrt-tenant-nav__layer-rail-link.smrt-tenant-nav__link--visible-active,
  .smrt-tenant-nav--collapsed a[aria-current],
  .smrt-tenant-nav--collapsed a.smrt-tenant-nav__link--visible-active {
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-tenant-nav__tool-badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    font: var(--smrt-typography-label-small-font);
    line-height: 1;
  }
  .smrt-tenant-nav__layer {
    border-radius: var(--smrt-nav-item-radius);
  }
  .smrt-tenant-nav__layer-heading,
  .smrt-tenant-nav a.smrt-tenant-nav__layer-link {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-large-size);
    font-weight: var(--smrt-typography-weight-semibold);
  }
  .smrt-tenant-nav__heading {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-large-size);
    font-weight: var(--smrt-typography-weight-semibold);
    border-radius: var(--smrt-nav-item-radius);
  }
  .smrt-tenant-nav__heading:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  .smrt-tenant-nav a {
    border-radius: var(--smrt-nav-item-radius);
    color: var(--smrt-color-on-surface);
    text-decoration: none;
  }
  /* One state layer for every row: a currentColor veil driven by the
  theme's hover / pressed tokens. The selected container fill and the
  start indicator below sit under it, so hover still reads on a selected
  row. */
  .smrt-tenant-nav a::after,
  .smrt-tenant-nav__heading::after {
    content: '';
    border-radius: inherit;
    background: currentColor;
    opacity: 0;
  }
  .smrt-tenant-nav a:hover::after,
  .smrt-tenant-nav__heading:hover::after {
    opacity: var(--smrt-state-hover);
  }
  .smrt-tenant-nav a:active::after,
  .smrt-tenant-nav__heading:active::after {
    opacity: var(--smrt-state-pressed);
  }
  .smrt-tenant-nav a[aria-disabled='true'] {
    opacity: var(--smrt-state-disabled);
  }
  /* Selected: container fill plus a start indicator bar, not just weight. */
  .smrt-tenant-nav a[aria-current='page'],
  .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active {
    background: var(--smrt-color-secondary-container);
    color: var(--smrt-color-on-secondary-container);
  }
  .smrt-tenant-nav a[aria-current='page']::before,
  .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active::before {
    content: '';
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
  }
  .smrt-tenant-nav a[aria-current='page'] > .smrt-tenant-nav__icon,
  .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active > .smrt-tenant-nav__icon {
    color: var(--smrt-color-primary);
  }
  @media (pointer: fine) {
    .smrt-tenant-nav--classic-comfortable a[aria-current='page'] > .smrt-tenant-nav__icon,
    .smrt-tenant-nav--classic-comfortable a.smrt-tenant-nav__link--visible-active > .smrt-tenant-nav__icon {
      color: var(--smrt-tenant-nav-kind-accent, inherit);
    }
  }
  .smrt-tenant-nav a[aria-current='page'] small,
  .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active small {
    color: inherit;
  }
  .smrt-tenant-nav__icon--placeholder {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-tenant-nav small {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-tenant-nav__attention {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-error);
  }
  /* Collapsed: the dot sits on the icon's corner. */
  .smrt-tenant-nav--collapsed .smrt-tenant-nav__attention {
    box-shadow: 0 0 0 var(--smrt-focus-ring-width) var(--smrt-surface-panel);
  }
  .smrt-tenant-nav__sr-only {
    border: 0;
  }
  /* Forced colors (#3908): selected and open states keep a non-colour indicator. */
  @media (forced-colors: active) {
    .smrt-tenant-nav a[aria-current='page'],
    .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active {
      background: Canvas;
      color: CanvasText;
      font-weight: var(--smrt-typography-weight-bold);
    }
    .smrt-tenant-nav a[aria-current='page']::before,
    .smrt-tenant-nav a.smrt-tenant-nav__link--visible-active::before {
      background: Highlight;
    }
    .smrt-tenant-nav a[aria-disabled='true'] {
      opacity: 1;
      color: GrayText;
    }
    .smrt-tenant-nav__action--badge,
    .smrt-tenant-nav :global(.smrt-tenant-nav__action--badge),
    .smrt-tenant-nav__status,
    .smrt-tenant-nav__tool-badge {
      border: thin solid ButtonText;
    }
  }
}
</style>
