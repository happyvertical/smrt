/**
 * Declarative package descriptor contract (`smrt-package.json`, ADR 0003 / #6625).
 *
 * Authored by a package at its root, exported as `./smrt-package.json`, and
 * interpreted by `smrt add`, `smrt remove`, `smrt doctor --packages`, and the
 * Vite preset without executing package code. Zero runtime code lives here.
 */

import type { SmrtRouteNavigationMeta } from './routes.js';

/** `<exports subpath>#<named export>`, e.g. `./svelte#ContentWorkspaceRoute`. */
export type SmrtExportRef = `.${string}#${string}`;

/** Closed set of mount-computed prop values resolved by the host mount table. */
export type SmrtMountValue =
  | { $mount: 'routesBase' }
  | { $mount: 'navigation' }
  | { $mount: `href:${string}` };

/** Non-model permission declared by a package descriptor. */
export interface SmrtDescriptorPermission {
  slug: string;
  name: string;
  description?: string;
  category?: string;
  defaultRoles: Array<'owner' | 'admin' | 'member' | 'viewer'>;
}

/** Mountable route page declared by a package descriptor. */
export interface SmrtDescriptorPage {
  id: string;
  title: string;
  description?: string;
  /** Default mount path; `[param]` segments only. */
  path: string;
  component: SmrtExportRef;
  /** Server-only subpath; result becomes the component's `data` prop. */
  load?: SmrtExportRef;
  actions?: SmrtExportRef;
  /** All required; `[]` means any signed-in user. */
  permissions: string[];
  /** Provider-qualified objects whose REST routes the page calls. */
  routes?: string[];
  packages?: string[];
  props?: Record<string, SmrtMountValue | unknown>;
  nav?: false | SmrtRouteNavigationMeta;
  /** Non-default values require `--eject page:<id>`. */
  render?: { ssr?: boolean; csr?: boolean };
}

/** Shell dock tool declared by a package descriptor. */
export interface SmrtDescriptorDockTool {
  id: string;
  label: string;
  component: SmrtExportRef;
  permissions: string[];
  props?: Record<string, SmrtMountValue | unknown>;
  order?: number;
}

/** Suggested assistant tool surfaced in `smrt add` plans (never auto-granted). */
export interface SmrtDescriptorToolSuggestion {
  tool: string;
  reason: string;
}

/** Model extension point advertised for `--extend`. */
export interface SmrtDescriptorExtension {
  /** Provider-qualified model name, e.g. `@happyvertical/smrt-content:Article`. */
  model: string;
  strategies: Array<'sti' | 'reference'>;
  description?: string;
}

/** Named selection of pages, dock tools, extra routes, packages, and suggested tools. */
export interface SmrtDescriptorPreset {
  description: string;
  pages: string[];
  dock?: string[];
  routes?: string[];
  packages?: string[];
  /** Listed in the plan; still not granted without explicit `--grant`. */
  assistantTools?: string[];
  config?: Record<string, unknown>;
}

/** `smrt-package.json` v1 contract; mirrors `docs/adr/0003-smrt-package.schema.json`. */
export interface SmrtPackageDescriptor {
  $schema?: string;
  $comment?: string;
  descriptorVersion: 1;
  /** Must equal `package.json` `name`. */
  package: string;
  requires?: {
    smrt?: string;
    packages?: string[];
  };
  permissions?: SmrtDescriptorPermission[];
  /** Browser subpaths whose import registers `ModuleUIRegistry` slots. */
  ui?: {
    register?: string[];
  };
  pages?: SmrtDescriptorPage[];
  dock?: SmrtDescriptorDockTool[];
  assistantTools?: SmrtDescriptorToolSuggestion[];
  webmcp?: {
    intents?: string[];
  };
  config?: {
    key: string;
    defaults?: Record<string, unknown>;
  };
  extensions?: SmrtDescriptorExtension[];
  presets: Record<string, SmrtDescriptorPreset>;
  defaultPreset: string;
}
