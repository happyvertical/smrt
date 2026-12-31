import type { host } from '#lib/server/smrt.js';
import { scopeModels } from '../native-operations/profile-models.js';

/** Products with one name, told apart by their code, unit and stock. */
export async function distinctProducts(
  surface: NonNullable<typeof host.recipeSurfaces>,
  locals: object,
  rows: readonly Record<string, unknown>[],
  options: { id: string; label: string }[],
) {
  const names = options.map(({ label }) => label.trim().toLowerCase());
  const alike = options.filter((_, index) =>
    names.some((name, at) => at !== index && name === names[index]),
  );
  if (!alike.length) return options;
  const ids = alike.map(({ id }) => id);
  const [units, levels] = await Promise.all([
    surface.stockUnits(locals, ids).catch(() => new Map<string, string>()),
    surface
      .modelPage(scopeModels.level, locals, 1, '', {
        field: 'skuId',
        values: ids,
      })
      .then(({ rows, more }) => (more ? null : rows))
      .catch(() => null),
  ]);
  return options.map((option) => {
    if (!ids.includes(option.id)) return option;
    const code = rows.find(({ id }) => id === option.id)?.code;
    const stock = levels
      ?.filter(
        ({ skuId, state }) => skuId === option.id && state === 'available',
      )
      .reduce((sum, { qty }) => sum + Number(qty), 0);
    const details = [
      // Setup makes up a code like this when the owner gave none.
      typeof code === 'string' && !/^SKU-[0-9A-F]{16}$/.test(code) ? code : '',
      [
        stock === undefined ? '' : String(Number(stock.toFixed(6))),
        units.get(option.id) ?? '',
      ]
        .filter(Boolean)
        .join(' '),
    ].filter(Boolean);
    return details.length
      ? { ...option, label: `${option.label} (${details.join(', ')})` }
      : option;
  });
}
