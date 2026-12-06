<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
// Executable examples and syntax remain unchanged in every language.
const syntax = { selector: '.smrt-admin-shell', stylesOff: '?styles=off' };

import { onDestroy } from 'svelte';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import { highlightCss } from '../theme/css-highlight.ts';
import {
  approveCustomCss,
  containCustomCss,
  customCssApproved,
  customCssDisabled,
  shellScopeOf,
} from '../theme/custom-css.svelte.ts';

interface Props {
  backHref?: string;
}
let { backHref = '#/configure/' }: Props = $props();
const css = $derived(cookbookStore.theme?.customCss ?? '');
let draftCss = $state('');
let editing = $state(false);
let timer: ReturnType<typeof setTimeout> | undefined;
const tokens = $derived(highlightCss(draftCss));
// CSS that arrived with a cookbook waits for the visitor's approval.
const pending = $derived(Boolean(css) && !editing && !customCssApproved(css));
let highlight = $state<HTMLElement | null>(null);
let editor = $state<HTMLTextAreaElement | null>(null);

$effect(() => {
  const stored = css;
  if (!editing || stored === draftCss) {
    draftCss = stored;
    editing = false;
  }
});

// Keep the current keystrokes on screen while the host confirms the cookbook.
$effect(() => {
  if (typeof document === 'undefined' || !editing || !draftCss) return;
  if (customCssDisabled(location.search)) return;
  const scope = shellScopeOf(editor);
  if (!scope) return;
  const contained = containCustomCss(draftCss, scope);
  if (!contained) return;
  const style = document.createElement('style');
  style.dataset.smrtPlannerDraft = '';
  style.textContent = contained;
  document.head.append(style);
  return () => style.remove();
});

function syncScroll() {
  if (highlight && editor) {
    highlight.scrollTop = editor.scrollTop;
    highlight.scrollLeft = editor.scrollLeft;
  }
}

function setCss(value: string) {
  cookbookStore.setTheme({
    ...cookbookStore.theme,
    customCss: value || undefined,
  });
}

function editCss(value: string) {
  // What the visitor types here is theirs to apply.
  approveCustomCss(value);
  draftCss = value;
  editing = true;
  clearTimeout(timer);
  timer = setTimeout(() => setCss(draftCss), 400);
}

onDestroy(() => {
  clearTimeout(timer);
  if (editing) setCss(draftCss);
});
</script>

<section class="smrt-advanced-styles__root" aria-labelledby="advanced-styles-title" data-smrt-component="AdvancedStyles">
  <a class="smrt-advanced-styles__back" href={backHref} data-sveltekit-reload={backHref.startsWith('/') ? true : undefined} data-smrt-part="nav">{i18n.t(M["planner.copy.back_to_theme_9146ee"])}</a>
  <div class="smrt-advanced-styles__heading" data-smrt-part="header">
    <div>
      <h1 id="advanced-styles-title">{i18n.t(M["planner.copy.advanced_styles_9b53f0"])}</h1>
      <p>{i18n.t(M["planner.copy.make_this_app_your_own_with_css_changes_appear_as_you_t_4e97ae"])}</p>
    </div>
    <span class="smrt-advanced-styles__live" data-smrt-part="status"><span aria-hidden="true"></span>{i18n.t(M["planner.copy.live_preview_f65ddc"])}</span>
  </div>
  {#if pending}
    <div class="smrt-advanced-styles__pending" data-smrt-part="status" role="status">
      <p>{i18n.t(M["planner.copy.this_cookbook_brings_its_own_css_it_is_not_applied_unti_1ef4be"])}</p>
      <button type="button" onclick={() => approveCustomCss(css)}>{i18n.t(M["planner.copy.apply_these_styles_2502bd"])}</button>
    </div>
  {/if}
  <label for="advanced-css">{i18n.t(M["planner.copy.custom_css_9d3b9a"])}</label>
  <div class="smrt-advanced-styles__editor" data-smrt-part="body">
    <pre bind:this={highlight} aria-hidden="true"><code>{#each tokens as token}<span data-smrt-part="label" class:smrt-advanced-styles__comment={token.kind === 'comment'} class:smrt-advanced-styles__selector={token.kind === 'selector'} class:smrt-advanced-styles__property={token.kind === 'property'} class:smrt-advanced-styles__value={token.kind === 'value'} class:smrt-advanced-styles__punctuation={token.kind === 'punctuation'}>{token.text}</span>{/each}</code></pre>
    <textarea id="advanced-css" bind:this={editor} value={draftCss} oninput={(event) => editCss(event.currentTarget.value)}
      onscroll={syncScroll} spellcheck="false" maxlength="65536" wrap="off"
      placeholder={i18n.t(M["planner.copy.add_your_app_styles_here_9f6762"])} aria-describedby="advanced-css-help"></textarea>
  </div>
  <p id="advanced-css-help" class="smrt-advanced-styles__help" data-smrt-part="description">{i18n.t(M["planner.copy.ask_your_agent_to_write_styles_here_or_start_with_a_sel_36eaed"])} <code>{syntax.selector}</code>{i18n.t(M["planner.copy.clearing_the_editor_removes_your_custom_styles_styles_a_7c9dbd"])} <code>{syntax.stylesOff}</code> {i18n.t(M["planner.copy.to_the_address_to_turn_them_off_7ae184"])}</p>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-advanced-styles__root {
    display: grid;
    gap: 1rem;
    max-inline-size: 72rem;
  }
  .smrt-advanced-styles__pending {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-3);
  }
  .smrt-advanced-styles__pending p {
    margin: 0;
  }
  .smrt-advanced-styles__heading {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 1rem;
  }
  h1, p {
    margin: 0;
  }
  .smrt-advanced-styles__heading p {
    margin-top: .35rem;
  }
  .smrt-advanced-styles__live {
    display: inline-flex;
    align-items: center;
    gap: .4rem;
    flex: none;
    padding: .4rem .65rem;
  }
  .smrt-advanced-styles__live span {
    inline-size: .5rem;
    block-size: .5rem;
  }
  .smrt-advanced-styles__editor {
    position: relative;
    min-block-size: 24rem;
    overflow: hidden;
  }
  pre, textarea {
    box-sizing: border-box;
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    padding: 1rem;
    overflow: auto;
    white-space: pre;
  }
  pre {
    pointer-events: none;
  }
  textarea {
    z-index: 1;
    resize: none;
  }
  @media (max-width: 42rem) {
    .smrt-advanced-styles__heading {
      display: grid;
    }
    .smrt-advanced-styles__live {
      justify-self: start;
    }
  }
}

@layer smrt.theme {
  .smrt-advanced-styles__pending {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-advanced-styles__back {
    color: var(--smrt-color-primary);
    font-weight: 700;
    text-decoration: none;
  }
  .smrt-advanced-styles__back:hover {
    text-decoration: underline;
  }
  h1 {
    font: var(--smrt-typography-headline-large-font);
    letter-spacing: var(--smrt-typography-headline-large-tracking);
  }
  .smrt-advanced-styles__heading p, .smrt-advanced-styles__help {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-advanced-styles__live {
    border-radius: 2rem;
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
    font-size: .8rem;
    font-weight: 700;
  }
  .smrt-advanced-styles__live span {
    border-radius: 50%;
    background: var(--smrt-color-primary);
  }
  label {
    font-weight: 700;
  }
  .smrt-advanced-styles__editor {
    border: var(--smrt-control-border);
    border-radius: var(--smrt-radius-large, .75rem);
    background: var(--smrt-surface-control);
  }
  .smrt-advanced-styles__editor:focus-within {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  pre, textarea {
    tab-size: 2;
    font: 500 .9rem/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    letter-spacing: normal;
  }
  pre {
    color: var(--smrt-color-on-surface);
  }
  textarea {
    border: 0;
    background: transparent;
    color: transparent;
    caret-color: var(--smrt-color-on-surface);
    -webkit-text-fill-color: transparent;
  }
  textarea::selection {
    background: color-mix(in srgb, var(--smrt-color-primary) 28%, transparent);
  }
  textarea:focus {
    outline: none;
  }
  textarea::placeholder {
    color: var(--smrt-color-on-surface-variant);
    -webkit-text-fill-color: var(--smrt-color-on-surface-variant);
  }
  /* Syntax roles on the theme's own colours, so they follow the scheme and
  the chosen brand instead of a fixed light/dark palette. */
  .smrt-advanced-styles__selector {
    color: var(--smrt-color-tertiary);
  }
  .smrt-advanced-styles__property {
    color: var(--smrt-color-primary);
  }
  .smrt-advanced-styles__value {
    color: var(--smrt-color-secondary);
  }
  .smrt-advanced-styles__comment {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-advanced-styles__punctuation {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-advanced-styles__help {
    font-size: .9rem;
  }
}

</style>
