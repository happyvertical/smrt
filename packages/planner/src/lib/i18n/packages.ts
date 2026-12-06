import catalogFile from '../catalog/catalog.json' with { type: 'json' };
import type { CatalogPackage } from '../catalog/types.ts';
import { humanize } from '../data/format.ts';
import type { PlannerFieldTranslator } from './fields.js';

export { packageCaptionMessageKey } from './package-keys.js';
export function presentPackageLabel(
  pkg: Pick<CatalogPackage, 'id' | 'packageName' | 'labelKey'> | string,
  i18n?: PlannerFieldTranslator,
  override?: string,
): string {
  if (override !== undefined) return override;
  const id = typeof pkg === 'string' ? pkg : pkg.id;
  const source =
    typeof pkg === 'string'
      ? catalogFile.packages.find((p) => p.id === id)
      : pkg;
  const key = source?.labelKey;
  return key && i18n?.hasMessage(key) ? i18n.t(key) : humanize(id);
}
export function presentPackageDescription(
  pkg: CatalogPackage,
  i18n?: PlannerFieldTranslator,
): string {
  if (pkg.description == null || pkg.description === '') return pkg.description;
  const key = pkg.descriptionKey;
  return key && i18n?.hasMessage(key) ? i18n.t(key) : pkg.description;
}
