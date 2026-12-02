import { describe, expect, it } from 'vitest';
import {
  localizePlaygroundModules,
  playgroundModulesFromExports,
} from '../runtime.js';
import type { SmrtPlaygroundModule } from '../types.js';

describe('request-local playground presentation', () => {
  it('projects keys and package factories without changing loaders, IDs or mock data', () => {
    const loadComponent = async () => ({ default: () => null });
    const module: SmrtPlaygroundModule = {
      packageName: 'app',
      displayName: 'Application',
      displayNameKey: 'app.name',
      entries: [
        {
          id: 'records',
          title: 'Records',
          titleKey: 'app.records',
          loadComponent,
          props: { name: 'User supplied name' },
          modes: { mock: { label: 'Mock', labelKey: 'app.mock' } },
        },
      ],
    };
    const original = module.entries[0];
    const dictionary: Record<string, string> = {
      'app.name': 'Aplicación',
      'app.records': 'Registros',
      'app.mock': 'Ejemplo',
    };
    const spanish = localizePlaygroundModules(
      [module],
      (key) => dictionary[key] ?? key,
    )[0];
    expect(spanish.displayName).toBe('Aplicación');
    expect(spanish.entries[0].title).toBe('Registros');
    expect(spanish.entries[0].loadComponent).toBe(loadComponent);
    expect(spanish.entries[0].props).toBe(original.props);
    expect(spanish.entries[0].id).toBe(original.id);
    expect(module.entries[0].title).toBe('Records');
    expect(
      localizePlaygroundModules([module], (key) => key)[0].entries[0].title,
    ).toBe('Records');
    const exported = playgroundModulesFromExports({
      default: module,
      getLocalizedPlayground: (t) => ({
        ...module,
        displayName: t('app.name'),
      }),
    });
    expect(
      localizePlaygroundModules(exported, (key) => dictionary[key] ?? key)[0]
        .displayName,
    ).toBe('Aplicación');
    expect(
      localizePlaygroundModules(exported, () => 'Changed again')[0].displayName,
    ).toBe('Changed again');
  });
});
