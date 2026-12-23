/** Shell-dependent props, kept outside the plain cookbook data contract. */
import type { AssistantTransport } from '@happyvertical/smrt-chat/svelte';
import type { Cookbook } from '@happyvertical/smrt-types';
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type {
  DictationSourceProvider,
  DictationTranscribe,
} from '@happyvertical/smrt-ui/forms';
import type { Component, ComponentProps, Snippet } from 'svelte';
import type AppShell from '../app/AppShell.svelte';
import type { DictationSetup } from '../onboarding/types.js';
import type { RecipeExportResolver } from '../overview/recipe-widgets.js';
import type { ScreenPolicy } from '../screens/types.js';
import type { CookbookBadgeSource } from './badges.js';
import type {
  BuildCookbookShellOptions,
  CookbookCatalog,
  CookbookLoaders,
  CookbookShortcutsLoader,
} from './types.js';

/** Props of `CookbookApp`; anything else is passed to `AppShell` unchanged. */
export interface CookbookAppProps
  extends Omit<
      ComponentProps<typeof AppShell>,
      | 'navGroups'
      | 'nav'
      | 'navMode'
      | 'layout'
      | 'onlayoutchange'
      | 'preset'
      | 'colorScheme'
      | 'borderRadius'
      | 'density'
      | 'contrast'
      | 'sectionHref'
      | 'title'
      | 'children'
    >,
    Pick<
      BuildCookbookShellOptions,
      'recipeOrder' | 'entryPath' | 'sectionPath' | 'href' | 'title'
    > {
  cookbook: Cookbook;
  catalog: CookbookCatalog;
  /** Shared host composition supplies the dock, transport and surface registry. */
  assistant?: {
    component: Component<{
      transport: AssistantTransport;
      registry: DataSurfaceRegistry;
      contextMode?: 'data-surfaces' | 'server';
      visible?: boolean;
      currentHref?: string;
      messageFormat?: 'text' | 'markdown';
      toolPresentation?: 'generic';
      introduction?: {
        lists: string[];
        actions: string[];
        configured: boolean;
        unavailable?: 'built-in';
        textOnly?: boolean;
        recordsOnly?: boolean;
      };
      dictation?: DictationSourceProvider | null;
      transcribe?: DictationTranscribe | null;
      dictationSetup?: DictationSetup | null;
      speakReplies?: boolean;
    }>;
    transport: AssistantTransport;
    registry: DataSurfaceRegistry;
    label?: string;
    /** Host-owned person-facing tool copy; raw provider history stays private. */
    toolPresentation?: 'generic';
    introduction?: {
      lists: string[];
      actions: string[];
      configured: boolean;
      unavailable?: 'built-in';
      textOnly?: boolean;
      recordsOnly?: boolean;
    };
    /**
     * Speech source for the dock's microphone. The host supplies one only when
     * recognition is on-device; `null`/absent leaves the composer without a
     * microphone. Audio never has a cloud fallback here.
     */
    dictation?: DictationSourceProvider | null;
    /**
     * Writes a recording down where the page has no recogniser of its own. The
     * same rule: only on this computer.
     */
    transcribe?: DictationTranscribe | null;
    /** This computer could take dictation once its speech files are downloaded. */
    dictationSetup?: DictationSetup | null;
    /**
     * Offer to read replies aloud, only with a voice installed on this
     * computer. The person turns it on; it is off until then.
     */
    speakReplies?: boolean;
  };
  /** Embedded/plugin hosts keep their content and navigation without in-app chat. */
  embed?: boolean;

  /** Resolved once by the owning policy engine at the server boundary. */
  fieldPolicies?: Readonly<Record<string, ScreenPolicy>>;
  /** Expanded section entries are the default; use `sections` for headings only. */
  navMode?: 'sections' | 'sections-with-items';
  /**
   * Data loaders for the `metric`, `records` and `chart` widgets. With
   * `metric` and `records`, section pages also show a record count and the
   * latest records of the section's lead model. `shortcuts` composes with the
   * registry's own entries (see {@link CookbookShortcutsLoader}).
   */
  loaders?: CookbookLoaders;
  /**
   * Counts for the badges recipes declare on their entries. Keep the object
   * stable across renders; without it no badge is drawn.
   */
  badges?: CookbookBadgeSource;
  /** Host capabilities handed to widget loaders that run in the browser. */
  widgetContext?: () => Record<string, unknown>;
  /**
   * Turns a recipe export reference (`'@acme/shop/svelte#SalesTotal'`) into
   * the export: a static map of dynamic imports in a bundled app. Without it,
   * recipe `widget` and `shell-widget` surfaces are ignored.
   */
  resolveExport?: RecipeExportResolver;
  /** Called with the cookbook after a layout or overview edit. */
  oncookbookchange?: (cookbook: Cookbook) => void;
  /** Let the application own shell markup while retaining recipe page context and preferences. */
  shellComponent?: (
    internals: never,
    props: ComponentProps<typeof AppShell>,
  ) => object;
  children: Snippet;
}
