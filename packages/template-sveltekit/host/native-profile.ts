/** The shipped native profile admits only these compiled package entry points. */
const packages = {
  inventory: {
    name: '@happyvertical/smrt-inventory',
    recipes: ['inventory.stock'],
  },
  commerce: {
    name: '@happyvertical/smrt-commerce',
    recipes: [
      'commerce.market-stock',
      'commerce.purchase-stock',
      'commerce.vendors',
    ],
  },
  reports: {
    name: '@happyvertical/smrt-reports',
    recipes: ['reports.runtime'],
  },
  products: {
    name: '@happyvertical/smrt-products',
    recipes: ['products.simple'],
  },
} as const;

type ProfileManifest = {
  packageName: string;
  packageVersion?: string;
  recipes?: unknown;
};

export function compileCookbookNativeProfile(
  profile: unknown,
  manifests: readonly ProfileManifest[],
): string {
  if (profile === undefined) return 'export const nativeStockProfile = null;';
  if (profile !== 'stock-market')
    throw new Error('Unknown native cookbook profile');
  const installed = Object.fromEntries(
    Object.entries(packages).map(([key, entry]) => {
      const manifest = manifests.find(
        ({ packageName }) => packageName === entry.name,
      );
      const recipes: unknown[] = Array.isArray(manifest?.recipes)
        ? manifest.recipes
        : [];
      if (
        !manifest?.packageVersion ||
        entry.recipes.some(
          (id) =>
            !recipes.some(
              (recipe) =>
                recipe &&
                typeof recipe === 'object' &&
                'id' in recipe &&
                recipe.id === id,
            ),
        )
      ) {
        throw new Error(
          `The stock-market profile requires the installed manifest for ${entry.name}`,
        );
      }
      return [
        key,
        {
          packageName: manifest.packageName,
          packageVersion: manifest.packageVersion,
          recipes,
        },
      ];
    }),
  );
  return `import * as inventory from '${packages.inventory.name}';
import * as commerce from '${packages.commerce.name}';
import * as reports from '${packages.reports.name}';
import * as products from '${packages.products.name}/stock-setup';
export const nativeStockProfile = { inventory, commerce, reports, products, installed: ${JSON.stringify(installed)} };`;
}
