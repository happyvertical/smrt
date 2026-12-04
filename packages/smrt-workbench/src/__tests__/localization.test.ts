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

it.each([
  ['en', '10,000', '0.0001', '0.0002', '-0.0001'],
  ['es', '10.000', '0,0001', '0,0002', '-0,0001'],
])('preserves interpolation precision and raw route metadata for %s', (locale, grouped, tiny, adjacent, negative) => {
  const loader = async () => {
    throw new Error('Projection must never invoke the loader');
  };
  const titleVariables = Object.freeze({
    count: 10000,
    tiny: 0.0001,
    adjacent: 0.0002,
    negative: -0.0001,
    zero: 0,
    name: 'SKU 0001',
  });
  const source: SmrtWorkbenchModule = {
    packageName: '@fixture/widgets',
    description: 'Module fallback',
    descriptionKey: 'module',
    descriptionVariables: { count: 10000 },
    routeModule: {
      packageName: '@fixture/widgets',
      descriptionKey: 'routeModule',
      descriptionVariables: { count: 10000 },
      routes: {
        main: {
          id: 'main',
          title: 'Route fallback',
          titleKey: 'routeTitle',
          titleVariables,
          descriptionKey: 'routeDescription',
          descriptionVariables: { name: 'Widget' },
          loadComponent: loader,
          props: { caller: 'Raw prop' },
        },
      },
    },
    docs: [
      {
        kind: 'readme',
        path: 'README.md',
        title: 'Host document',
        titleKey: 'unknown',
        titleVariables: { count: 10000 },
      },
    ],
    examples: [
      {
        id: 'example',
        source: 'readme',
        title: 'Example fallback',
        titleKey: 'example',
        titleVariables: { count: 2 },
        code: 'const t = "{}";',
      },
    ],
    recommendedCommands: [
      {
        id: 'help',
        label: 'Help',
        command: 'pnpm help',
        descriptionKey: 'recommendation',
        descriptionVariables: { name: 'Widget' },
      },
    ],
  };
  const original = JSON.stringify(source);
  const translated = localizeWorkbenchModules(
    [source],
    (key, vars) => {
      if (key === 'unknown') return key;
      if (key === 'routeTitle') {
        return `${vars?.name} (${vars?.count}, ${vars?.tiny}, ${vars?.adjacent}, ${vars?.negative}, ${vars?.zero})`;
      }
      return `${key}: ${vars?.count ?? vars?.name}`;
    },
    locale,
  )[0];
  expect.soft(translated.description).toBe(`module: ${grouped}`);
  expect
    .soft(translated.routeModule?.description)
    .toBe(`routeModule: ${grouped}`);
  expect.soft(translated.routeModule?.routes.main).toMatchObject({
    id: 'main',
    title: `SKU 0001 (${grouped}, ${tiny}, ${adjacent}, ${negative}, 0)`,
    description: 'routeDescription: Widget',
    props: { caller: 'Raw prop' },
  });
  expect(translated.routeModule?.routes.main.loadComponent).toBe(loader);
  expect(translated.routeModule?.routes.main.titleVariables).toBe(
    titleVariables,
  );
  expect(translated.docs?.[0]).toMatchObject({
    title: 'Host document',
    path: 'README.md',
  });
  expect
    .soft(translated.examples?.[0])
    .toMatchObject({ title: 'example: 2', code: 'const t = "{}";' });
  expect.soft(translated.recommendedCommands?.[0]).toMatchObject({
    description: 'recommendation: Widget',
    command: 'pnpm help',
  });
  expect(JSON.stringify(source)).toBe(original);
});
