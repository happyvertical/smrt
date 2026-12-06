<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { messageCatalog } from '../../src/i18n/catalog.js';
import WorkbenchHost from '../../src/svelte/WorkbenchHost.svelte';
import type {
  SmrtWorkbenchModule,
  SmrtWorkbenchProject,
  WorkbenchApiParameterSummary,
  WorkbenchPackageSummary,
} from '../../src/types.js';

let {
  initialLocale = 'en',
  initialPackageScope = false,
}: {
  initialLocale?: 'en' | 'es';
  initialPackageScope?: boolean;
} = $props();

const packageName = '@fixture/widgets';
const parameters = (
  surface: string,
  location: WorkbenchApiParameterSummary['location'],
): WorkbenchApiParameterSummary[] => [
  {
    name: `${surface}Param`,
    location,
    description: `Authored ${surface} parameter help`,
    descriptionKey: `fixture.missing.${surface}.parameter`,
  },
  { name: 'withoutHelp', location },
];

const widget: WorkbenchPackageSummary = {
  name: packageName,
  source: 'app',
  scripts: {},
  dependencies: {},
  devDependencies: {},
  peerDependencies: {},
  smrtDependencies: [],
  sdkDependencies: [],
  exportKeys: [],
  docs: [],
  examples: [],
  knowledge: {
    objectCount: 1,
    relationshipCount: 0,
    promptCount: 0,
    mcpToolCount: 0,
    surfaceCount: 0,
    tags: [],
    risks: [],
    objectNames: ['Widget'],
  },
  api: {
    objectNames: ['Widget'],
    objects: [
      {
        name: 'Widget',
        fields: [
          {
            name: 'missingType',
            description: 'Authored field help',
            descriptionKey: 'fixture.missing.field',
          },
          { name: 'typed', type: 'custom_wire_type' },
          { name: 'literalType', type: 'unknown' },
        ],
      },
    ],
    restEndpoints: [
      {
        objectName: 'Widget',
        action: 'list',
        method: 'GET',
        path: '/api/widgets',
        description: 'Authored REST endpoint help',
        descriptionKey: 'fixture.missing.rest',
        parameters: [
          ...parameters('REST', 'query'),
          {
            name: 'limit',
            location: 'query',
            description: 'Original limit',
            descriptionKey: 'fixture.limit',
            descriptionVariables: { count: 10000 },
          },
        ],
      },
    ],
    cliCommands: [
      {
        objectName: 'Widget',
        action: 'get',
        command: 'widget:get',
        description: 'Authored CLI command help',
        descriptionKey: 'fixture.missing.cli',
        parameters: parameters('CLI', 'argument'),
      },
    ],
    mcpTools: [
      {
        objectName: 'Widget',
        action: 'list',
        toolName: 'widget_list',
        description: 'Authored MCP tool help',
        descriptionKey: 'fixture.missing.mcp',
        parameters: parameters('MCP', 'input'),
      },
    ],
    endpointCount: 1,
    routeFiles: [],
  },
  migrations: [],
  routeModuleCount: 1,
  routeCount: 3,
  playgroundEntryCount: 0,
  recommendedCommands: [],
};

const originalProject: SmrtWorkbenchProject = {
  generatedAt: '2026-12-04T00:00:00.000Z',
  scope: {
    mode: 'workspace',
    cwd: '/fixture',
    projectRoot: '/fixture',
    packageManager: 'pnpm',
  },
  packages: [
    widget,
    { ...widget, name: '@fixture/versioned', version: '2.3.4-rc.1' },
    { ...widget, name: '@fixture/literal-version', version: 'unversioned' },
  ],
};
let project = $state.raw(
  untrack(() =>
    initialPackageScope
      ? {
          ...originalProject,
          scope: { ...originalProject.scope, mode: 'package', packageName },
        }
      : originalProject,
  ),
);
let activeLoads = $state(0);
let replacementLoads = $state(0);
let delayedLoads = $state(0);
let delayedSettlements = $state(0);
const delayed = Promise.withResolvers<void>();

async function loadDraft() {
  untrack(() => {
    activeLoads += 1;
  });
  return import('./DraftRoute.svelte');
}
async function loadReplacement() {
  untrack(() => {
    replacementLoads += 1;
  });
  return import('./DraftRoute.svelte');
}
async function loadDelayed() {
  untrack(() => {
    delayedLoads += 1;
  });
  await delayed.promise;
  const result = await import('./DraftRoute.svelte');
  delayedSettlements += 1;
  return result;
}

const originalModule = {
  packageName,
  description: 'Original module',
  descriptionKey: 'fixture.module',
  descriptionVariables: { count: 10000 },
  routeModule: {
    packageName,
    routes: {
      draft: {
        id: 'draft',
        title: 'Original route',
        titleKey: 'fixture.route',
        titleVariables: {
          count: 10000,
          tiny: 0.0001,
          adjacent: 0.0002,
          negative: -0.0001,
          zero: 0,
          name: 'SKU 0001',
        },
        description: 'Original route detail',
        descriptionKey: 'fixture.route_detail',
        descriptionVariables: { name: 'Widget' },
        loadComponent: loadDraft,
        defaultPath: '/draft',
        props: { label: 'Draft implementation' },
        nav: { order: 0 },
      },
      alternate: {
        id: 'alternate',
        title: 'Alternate route',
        loadComponent: loadDraft,
        props: { label: 'Alternate implementation' },
        nav: { order: 1 },
      },
      delayed: {
        id: 'delayed',
        title: 'Delayed route',
        loadComponent: loadDelayed,
        props: { label: 'Delayed implementation' },
        nav: { order: 2 },
      },
    },
  },
  docs: [
    {
      kind: 'readme',
      title: 'Original document',
      titleKey: 'fixture.document',
      titleVariables: { count: 10000 },
      path: '/fixture/README.md',
      content: '# Readme\n\nUnchanged document source.',
    },
  ],
  examples: [
    {
      id: 'readme-example',
      title: 'Original example',
      titleKey: 'workbench.example.readme',
      titleVariables: { count: 2 },
      code: 'const widget = 1;',
      source: 'readme',
    },
  ],
} satisfies SmrtWorkbenchModule;
let modules = $state.raw<SmrtWorkbenchModule[]>([originalModule]);
function replaceLoader() {
  const routeModule = originalModule.routeModule;
  modules = [
    {
      ...originalModule,
      routeModule: {
        ...routeModule,
        routes: {
          ...routeModule.routes,
          draft: {
            ...routeModule.routes.draft,
            loadComponent: loadReplacement,
            props: { label: 'Replacement implementation' },
          },
        },
      },
    },
  ];
}
function replaceSource() {
  modules = [{ ...modules[0] }];
}
function replaceProject() {
  project = {
    ...project,
    scope: { ...project.scope, projectRoot: '/next-fixture' },
  };
}
const fixtureMessages = {
  en: {
    'fixture.route': 'Draft route {count} ({name}, {tiny}, {adjacent}, {negative}, {zero})',
    'fixture.route_detail': 'Route for {name}',
    'fixture.module': 'Module for {count} widgets',
    'fixture.document': 'Document {count}',
    'fixture.limit': 'Limit {count}',
  },
  es: {
    'fixture.route': 'Ruta de borrador {count} ({name}, {tiny}, {adjacent}, {negative}, {zero})',
    'fixture.route_detail': 'Ruta para {name}',
    'fixture.module': 'Módulo para {count} componentes',
    'fixture.document': 'Documento {count}',
    'fixture.limit': 'Límite {count}',
  },
};
function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      ...fixtureMessages[locale],
    },
  };
}
const i18n = setI18nContext(
  createI18nContext(snapshot(untrack(() => initialLocale))),
);
</script>

<button type="button" onclick={() => i18n.snapshot = snapshot(i18n.locale === 'en' ? 'es' : 'en')}>Switch fixture locale</button>
<button type="button" onclick={replaceLoader}>Replace draft loader</button>
<button type="button" onclick={replaceSource}>Replace module source</button>
<button type="button" onclick={replaceProject}>Replace project source</button>
<button type="button" onclick={() => delayed.resolve()}>Resolve delayed loader</button>
<output aria-label="Draft loads">{activeLoads}</output>
<output aria-label="Replacement loads">{replacementLoads}</output>
<output aria-label="Delayed loads">{delayedLoads}</output>
<output aria-label="Delayed settlements">{delayedSettlements}</output>

<WorkbenchHost {project} {modules} />
