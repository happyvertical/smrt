const playground = {
  packageName: '@happyvertical/smrt-svelte',
  displayName: 'Svelte Integration',
  displayNameKey: 'ui.svelte_playground.displayName',
  entries: [
    {
      id: 'shell-styleless',
      title: 'Styleless Shell',
      titleKey: 'ui.svelte_playground.title',
      descriptionKey: 'ui.svelte_playground.description',
      description:
        'Shell regions, drawers, and sorted components nested in Card slots.',
      loadComponent: () => import('./playground/ShellStylelessPreview.svelte'),
      tags: ['shell', 'styling', 'unstyled'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: 'ui.svelte_playground.interactive',
        },
      },
    },
  ],
};

export function getLocalizedPlayground(t: (key: string) => string) {
  const resolve = (key: string, fallback: string) => {
    const translated = t(key);
    return translated === key ? fallback : translated;
  };
  return {
    ...playground,
    displayName: resolve(playground.displayNameKey, playground.displayName),
    entries: playground.entries.map((entry) => ({
      ...entry,
      title: resolve(entry.titleKey, entry.title),
      description: resolve(entry.descriptionKey, entry.description),
      modes: {
        mock: {
          ...entry.modes.mock,
          label: resolve(entry.modes.mock.labelKey, entry.modes.mock.label),
        },
      },
    })),
  };
}
export default playground;
