<script lang="ts">
import {
  getThemeContext,
  type ThemePreset,
} from '@happyvertical/smrt-ui/themes';
import { onMount } from 'svelte';
import { cookbookStore } from '../cookbook/store.svelte.ts';
import {
  containCustomCss,
  customCssApproved,
  customCssDisabled,
  shellScopeOf,
} from '../theme/custom-css.svelte.ts';
import { resolveTheme } from '../theme/runtime.ts';
import type { ColorSchemeSetting } from '../theme/theme.ts';

// The app document owns the theme. This applies it to the shell's
// ThemeProvider once the saved document is read, and reads back a preset or
// scheme change made through the provider's own controls (ThemeSwitcher, the
// shell's color-scheme toggle) so that it is saved with the document.
const context = getThemeContext();
let {
  deferInitial = false,
  presetOverride,
}: { deferInitial?: boolean; presetOverride?: string } = $props();
// A hosted shell's own provider reads browser-local preferences on mount;
// deferring the first apply lets the plan's theme win over them.
let ready = $state(false);
onMount(() => {
  if (!deferInitial) {
    ready = true;
    return;
  }
  const timer = setTimeout(() => {
    ready = true;
  }, 0);
  return () => clearTimeout(timer);
});

// What this bridge last told the provider, to tell its own writes from a
// person's. Null until the document has been applied once.
let applied: { preset: string; colorScheme: ColorSchemeSetting } | null = null;

// Document -> provider.
$effect(() => {
  if (!cookbookStore.loaded || !ready) return;
  const wanted = resolveTheme(cookbookStore.theme);
  if (presetOverride) wanted.preset = presetOverride;
  if (
    applied?.preset === wanted.preset &&
    applied.colorScheme === wanted.colorScheme
  ) {
    return;
  }
  applied = wanted;
  if (context.state.preset !== wanted.preset)
    context.setPreset(wanted.preset as ThemePreset);
  if (context.state.colorScheme !== wanted.colorScheme) {
    context.setColorScheme(wanted.colorScheme);
  }
});

// The palette is the document's pick, like the preset: applied over a pick the
// provider restored from browser storage. Absent leaves the provider alone (an
// app default, or the person's stored pick) unless this bridge applied one
// earlier; then it is cleared, so removing or undoing it repaints.
// `docPalette` is what the document last asked for; `seenPick` is the pick the
// provider held after the last sync (an unknown id resolves to the default
// there, so it is compared as the provider reports it, never as written).
let docPalette: string | null | undefined;
let seenPick: string | null | undefined;
const currentPick = () =>
  context.state.palettePicked ? context.state.palette : null;

$effect(() => {
  if (!cookbookStore.loaded || !ready) return;
  const wanted = cookbookStore.theme?.palette ?? null;
  if (docPalette !== undefined && wanted === docPalette) return;
  const first = docPalette === undefined;
  docPalette = wanted;
  if (wanted) context.setPalette(wanted);
  else if (!first) context.clearPalette();
  if (wanted || !first) {
    seenPick = currentPick();
    return;
  }
  // Nothing to apply on the first pass: take the provider as it is once it has
  // read its stored preferences (a tick on), so a restored pick is a baseline
  // rather than a change to write into the document.
  // (Not cleared on a re-run: a later pass returns early and would not re-arm.)
  setTimeout(() => {
    seenPick ??= currentPick();
  }, 0);
});

// Document -> provider: corner radius, density and contrast. The cookbook is
// the visitor's own choice here (the Theme tab edits it), so it is applied over
// a preference the provider read from browser storage, as the preset is.
// Absent values are the provider's defaults: the preset's own radius, no
// density override, contrast following the device.
$effect(() => {
  if (!cookbookStore.loaded || !ready) return;
  const theme = cookbookStore.theme;
  const wanted = {
    borderRadius: theme?.borderRadius ?? 'md',
    density: theme?.density,
    contrast: theme?.contrast ?? 'auto',
  } as const;
  const { borderRadius, density, contrast } = context.state.config;
  if (
    borderRadius === wanted.borderRadius &&
    density === wanted.density &&
    (contrast ?? 'auto') === wanted.contrast
  ) {
    return;
  }
  context.updateConfig(wanted);
});

// Provider -> document.
$effect(() => {
  const { preset, colorScheme } = context.state;
  if (!applied || !cookbookStore.loaded) return;
  const before = applied;
  if (preset !== before.preset) {
    applied = { ...before, preset };
    cookbookStore.setTheme({
      ...cookbookStore.theme,
      preset,
      fontFamily:
        cookbookStore.theme?.fontFamily ??
        cookbookStore.theme?.custom?.fontFamily,
      custom: undefined,
    });
  }
  if (colorScheme !== before.colorScheme) {
    applied = { ...(applied ?? before), colorScheme };
    cookbookStore.setTheme({ ...cookbookStore.theme, colorScheme });
  }
});

// Provider -> document: a palette picked through the provider's own controls
// is saved with the document, as a preset is. Only a change since the last sync
// counts, so a pick restored from storage is not written into the document.
$effect(() => {
  const pick = currentPick();
  if (seenPick === undefined || !cookbookStore.loaded) return;
  if (pick === seenPick) return;
  seenPick = pick;
  docPalette = pick;
  cookbookStore.setTheme({
    ...cookbookStore.theme,
    palette: pick ?? undefined,
  });
});

// Marks where this bridge sits, to find the one shell its CSS may style.
let anchor = $state<HTMLElement | null>(null);

// Each mounted Planner owns its own style element. Cookbook CSS is untrusted:
// it applies only once approved, contained to the app shell without external
// loads (see theme/custom-css), and `?styles=off` switches it off.
$effect(() => {
  if (typeof document === 'undefined' || !cookbookStore.loaded) return;
  const css = cookbookStore.theme?.customCss;
  if (!css || customCssDisabled(location.search) || !customCssApproved(css))
    return;
  const scope = shellScopeOf(anchor);
  if (!scope) return;
  const contained = containCustomCss(css, scope);
  if (!contained) return;
  const style = document.createElement('style');
  style.dataset.smrtPlannerCustom = '';
  style.textContent = contained;
  document.head.append(style);
  return () => style.remove();
});
</script>

<span bind:this={anchor} hidden data-smrt-planner-anchor></span>
