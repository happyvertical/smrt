<script lang="ts">
import { localizePlannerRecipe } from '../i18n/recipes.js';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();
const recipes = $derived(
  authoredRecipes.map((recipe) => localizePlannerRecipe(recipe, i18n.t)),
);

// Find anything in the planner: the pages of the menu as it is laid out (a
// section the visitor hid stays hidden), the planner's own tabs, and every
// feature, which the palette adds to the cookbook. Mounted once, in the
// header, by the layout; Mod+K opens it.
import {
  CommandPalette,
  createNavigationProvider,
  type PaletteProvider,
} from '@happyvertical/smrt-svelte/command-palette';
import { useShellLayout } from '@happyvertical/smrt-svelte/workspace';
import { goto } from '$app/navigation';
import { plannerProviders } from '../features/palette.ts';
import { appHref } from '../planner/app.svelte.ts';
import { recipes as authoredRecipes } from '../recipes/index.ts';
import { recipeState } from '../recipes/state.svelte.ts';

const layout = useShellLayout();

const providers: readonly PaletteProvider[] = $derived([
  createNavigationProvider({
    nav: () => layout.applied.nav,
    groups: () => layout.applied.groups,
  }),
  ...plannerProviders({
    t: i18n.t,
    recipes,
    isOn: (id) => recipeState.has(id),
    add: (id) => recipeState.add(id),
    href: (tab) => appHref(`/?tab=${tab}`),
  }),
]);
</script>

<CommandPalette
  {providers}
  navigate={(href) => goto(href)}
  label={i18n.t(M["planner.copy.search_49c266"])}
/>
