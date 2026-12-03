import { expect, it } from 'vitest';
import { localizeWorkbenchModules, mergeWorkbenchModules } from '../runtime.js';
import type { SmrtWorkbenchModule } from '../types.js';

it('projects authored labels reactively without changing commands, route IDs, example code or source metadata', () => {
  const original: SmrtWorkbenchModule = {
    packageName: '@example/widgets',
    displayName: 'Widgets',
    displayNameKey: 'widgets.title',
    description: 'Manage widgets',
    descriptionKey: 'widgets.description',
    recommendedCommands: [
      {
        id: 'test',
        label: 'Test widgets',
        labelKey: 'widgets.test',
        command: 'pnpm test',
      },
    ],
    examples: [
      {
        id: 'demo',
        title: 'Demo',
        titleKey: 'widgets.demo',
        code: 'const widget = 1;',
        source: 'file',
      },
    ],
    routeModule: {
      packageName: '@example/widgets',
      routes: {
        home: {
          id: 'home',
          title: 'Widgets',
          titleKey: 'widgets.title',
          nav: { label: 'Open widgets', labelKey: 'widgets.open' },
        },
      },
    },
  };
  const dictionary: Record<string, string> = {
    'widgets.title': 'Componentes',
    'widgets.description': 'Gestionar componentes',
    'widgets.test': 'Probar componentes',
    'widgets.demo': 'Demostración',
    'widgets.open': 'Abrir componentes',
  };
  const localized = localizeWorkbenchModules(
    [original],
    (key) => dictionary[key] ?? key,
  );
  expect(localized[0].displayName).toBe('Componentes');
  expect(localized[0].description).toBe('Gestionar componentes');
  expect(localized[0].recommendedCommands?.[0]).toMatchObject({
    id: 'test',
    label: 'Probar componentes',
    command: 'pnpm test',
  });
  expect(localized[0].examples?.[0]).toMatchObject({
    title: 'Demostración',
    code: 'const widget = 1;',
  });
  expect(mergeWorkbenchModules(localized)[0].routes[0]).toMatchObject({
    id: 'home',
    title: 'Componentes',
    nav: { label: 'Abrir componentes' },
  });
  expect(original.displayName).toBe('Widgets');
  expect(
    localizeWorkbenchModules([original], (key) => key)[0].displayName,
  ).toBe('Widgets');
});

it('localizes generated API parameter explanations without changing protocol identifiers', async () => {
  const { restEndpointsFrom } = await import('../discovery.js');
  const { localizeWorkbenchProject } = await import('../runtime.js');
  const endpoints = restEndpointsFrom({
    name: 'Widget',
    className: 'Widget',
    collection: 'widgets',
    decoratorConfig: { api: true },
  });
  const list = endpoints.find((endpoint) => endpoint.action === 'list')!;
  expect(list.description).toBe('List Widget objects');
  expect(list.descriptionKey).toBe('workbench.api.rest.list');
  const project = {
    packages: [
      {
        name: '@example/widgets',
        docs: [],
        examples: [],
        recommendedCommands: [],
        api: {
          objects: [],
          restEndpoints: [list],
          cliCommands: [],
          mcpTools: [],
        },
      },
    ],
  } as never;
  const spanish: Record<string, string> = {
    'workbench.api.rest.list': 'Listar objetos {className}',
    'workbench.parameter.maximum_number_of_items_to_return':
      'Número máximo de elementos que devolver.',
    'workbench.parameter.number_of_items_to_skip':
      'Número de elementos que omitir.',
  };
  const localized = localizeWorkbenchProject(
    project,
    (key, vars = {}) =>
      (spanish[key] ?? key).replace(/\{([^{}]+)\}/g, (_, name) =>
        String(vars[name]),
      ),
    'es',
  );
  expect(localized.packages[0].api.restEndpoints[0]).toMatchObject({
    path: list.path,
    method: list.method,
    description: 'Listar objetos Widget',
  });
  expect(
    localized.packages[0].api.restEndpoints[0].parameters[0],
  ).toMatchObject({
    name: 'limit',
    type: 'integer',
    description: 'Número máximo de elementos que devolver.',
  });
  expect(list.parameters[0].description).toBe(
    'Maximum number of items to return.',
  );
});
