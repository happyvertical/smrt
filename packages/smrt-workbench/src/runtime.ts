import type {
  ResolvedWorkbenchModule,
  ResolvedWorkbenchRouteEntry,
  SmrtWorkbenchModule,
  SmrtWorkbenchModuleExport,
  SmrtWorkbenchRouteModule,
} from './types.js';
import { displayNameForSmrtPackage } from './utils.js';

export type {
  ResolvedWorkbenchModule,
  ResolvedWorkbenchRouteEntry,
  SmrtWorkbenchModule,
  SmrtWorkbenchModuleExport,
  SmrtWorkbenchRouteDefinition,
  SmrtWorkbenchRouteModule,
} from './types.js';

export function defineWorkbenchModule(
  module: SmrtWorkbenchModule,
): SmrtWorkbenchModule {
  return module;
}

export function coerceWorkbenchModules(
  input: SmrtWorkbenchModuleExport | null | undefined,
): SmrtWorkbenchModule[] {
  if (!input) {
    return [];
  }

  if (Array.isArray(input)) {
    return input.filter(Boolean);
  }

  if ('modules' in input && Array.isArray(input.modules)) {
    return input.modules.filter(Boolean);
  }

  return [input as SmrtWorkbenchModule];
}

function collectRouteModules(
  module: SmrtWorkbenchModule,
): SmrtWorkbenchRouteModule[] {
  return [
    ...(module.routeModule ? [module.routeModule] : []),
    ...(module.routeModules || []),
  ].filter(Boolean);
}

export function qualifyWorkbenchRouteId(
  packageName: string,
  routeId: string,
): string {
  return `${packageName}:${routeId}`;
}

export function workbenchRouteHash(routeId: string): string {
  return `#${routeId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
}

export function findWorkbenchRouteByHash(
  routes: ResolvedWorkbenchRouteEntry[],
  hash: string,
): ResolvedWorkbenchRouteEntry | null {
  if (!hash.startsWith('#')) {
    return null;
  }

  let fragment: string;
  try {
    fragment = decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
  return (
    routes.find(
      (route) =>
        fragment === route.id ||
        fragment === route.qualifiedId ||
        `#${fragment}` === workbenchRouteHash(route.id),
    ) || null
  );
}

export function normalizeWorkbenchModule(
  module: SmrtWorkbenchModule,
): ResolvedWorkbenchModule {
  const displayName =
    module.displayName || displayNameForSmrtPackage(module.packageName);
  const routeModules = collectRouteModules(module);
  const routes: ResolvedWorkbenchRouteEntry[] = routeModules
    .flatMap((routeModule) => {
      const moduleDisplayName = routeModule.displayName || displayName;

      return Object.entries(routeModule.routes || {}).map(
        ([routeKey, route]) => {
          const routeId = route.id || routeKey;
          return {
            ...route,
            packageName: routeModule.packageName || module.packageName,
            moduleDisplayName,
            routeKey,
            qualifiedId: qualifyWorkbenchRouteId(
              routeModule.packageName || module.packageName,
              routeId,
            ),
            defaultPath: route.defaultPath || `/${routeId}`,
          };
        },
      );
    })
    .sort((left, right) => {
      const leftOrder = left.nav?.order ?? 999;
      const rightOrder = right.nav?.order ?? 999;
      const orderDiff = leftOrder - rightOrder;
      return orderDiff !== 0
        ? orderDiff
        : left.title.localeCompare(right.title);
    });

  return {
    ...module,
    displayName,
    routeModules,
    routes,
  };
}

export function mergeWorkbenchModules(
  modules: SmrtWorkbenchModule[],
): ResolvedWorkbenchModule[] {
  const byPackage = new Map<string, SmrtWorkbenchModule>();

  for (const module of modules) {
    const existing = byPackage.get(module.packageName);
    if (!existing) {
      byPackage.set(module.packageName, { ...module });
      continue;
    }

    byPackage.set(module.packageName, {
      ...existing,
      ...module,
      routeModule: undefined,
      routeModules: [
        ...(existing.routeModules || []),
        ...(existing.routeModule ? [existing.routeModule] : []),
        ...(module.routeModules || []),
        ...(module.routeModule ? [module.routeModule] : []),
      ],
      recommendedCommands: [
        ...(existing.recommendedCommands || []),
        ...(module.recommendedCommands || []),
      ],
      docs: [...(existing.docs || []), ...(module.docs || [])],
      examples: [...(existing.examples || []), ...(module.examples || [])],
    });
  }

  return [...byPackage.values()]
    .map((module) => normalizeWorkbenchModule(module))
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
}

function formatMessageVariables(variables: unknown, locale: string) {
  if (!variables || typeof variables !== 'object') return undefined;

  return Object.fromEntries(
    Object.entries(variables).map(([name, value]) => [
      name,
      typeof value === 'number'
        ? new Intl.NumberFormat(locale, {
            maximumSignificantDigits: 21,
          }).format(value)
        : value,
    ]),
  );
}

/** Translate authored presentation keys on fresh projections, preserving identifiers and copyable code. */
export function localizeWorkbenchModules(
  modules: readonly SmrtWorkbenchModule[],
  translate: (key: string, variables?: Record<string, unknown>) => string,
  locale = 'en',
): SmrtWorkbenchModule[] {
  const text = (
    key: string | undefined,
    fallback: string | undefined,
    variables?: Record<string, string | number>,
  ) => {
    if (!key) return fallback;
    const value = translate(key, formatMessageVariables(variables, locale));
    return value === key ? fallback : value;
  };
  const routeModule = (
    module: SmrtWorkbenchRouteModule,
  ): SmrtWorkbenchRouteModule => ({
    ...module,
    displayName: text(module.displayNameKey, module.displayName),
    description: text(
      module.descriptionKey,
      module.description,
      module.descriptionVariables,
    ),
    routes: Object.fromEntries(
      Object.entries(module.routes).map(([id, route]) => [
        id,
        {
          ...route,
          title: text(route.titleKey, route.title, route.titleVariables)!,
          description: text(
            route.descriptionKey,
            route.description,
            route.descriptionVariables,
          ),
          nav: route.nav
            ? {
                ...route.nav,
                label: text(route.nav.labelKey, route.nav.label),
                description: text(
                  route.nav.descriptionKey,
                  route.nav.description,
                ),
              }
            : undefined,
        },
      ]),
    ),
  });
  return modules.map((module) => ({
    ...module,
    displayName: text(module.displayNameKey, module.displayName),
    description: text(
      module.descriptionKey,
      module.description,
      module.descriptionVariables,
    ),
    routeModule: module.routeModule
      ? routeModule(module.routeModule)
      : undefined,
    routeModules: module.routeModules?.map(routeModule),
    recommendedCommands: module.recommendedCommands?.map((command) => ({
      ...command,
      label: text(command.labelKey, command.label)!,
      description: text(
        command.descriptionKey,
        command.description,
        command.descriptionVariables,
      ),
    })),
    examples: module.examples?.map((example) => ({
      ...example,
      title: text(example.titleKey, example.title, example.titleVariables)!,
    })),
    docs: module.docs?.map((document) => ({
      ...document,
      title: text(document.titleKey, document.title, document.titleVariables)!,
    })),
  }));
}

/** Request-local projection of generated workbench copy; authored schema/docs remain literal. */
export function localizeWorkbenchProject(
  project: import('./types.js').SmrtWorkbenchProject,
  translate: (key: string, variables?: Record<string, unknown>) => string,
  locale = 'en',
): import('./types.js').SmrtWorkbenchProject {
  function presented<T extends object>(value: T): T {
    const copy = { ...value } as Record<string, unknown>;
    for (const field of ['label', 'title', 'description']) {
      const key = copy[field + 'Key'];
      if (typeof key !== 'string') continue;
      const translated = translate(
        key,
        formatMessageVariables(copy[field + 'Variables'], locale),
      );
      if (translated !== key) copy[field] = translated;
    }
    return copy as T;
  }
  return {
    ...project,
    packages: project.packages.map((pkg) => ({
      ...presented(pkg),
      docs: pkg.docs.map(presented),
      examples: pkg.examples.map(presented),
      recommendedCommands: pkg.recommendedCommands.map(presented),
      api: {
        ...pkg.api,
        objects: pkg.api.objects.map((object) => ({
          ...presented(object),
          fields: object.fields.map(presented),
        })),
        restEndpoints: pkg.api.restEndpoints.map((endpoint) => ({
          ...presented(endpoint),
          parameters: endpoint.parameters.map(presented),
        })),
        cliCommands: pkg.api.cliCommands.map((command) => ({
          ...presented(command),
          parameters: command.parameters.map(presented),
        })),
        mcpTools: pkg.api.mcpTools.map((tool) => ({
          ...presented(tool),
          parameters: tool.parameters.map(presented),
        })),
      },
    })),
  };
}
