import type { AppHost } from '../../engine/host.ts';
import type { EnginePrincipal } from '../../engine/principal.ts';
import type { RecordRow } from '../ui/types.ts';

type SaleRecordsHost = Pick<AppHost, 'def' | 'listByIds'>;

/** Mirrors the engine's persisted posted-sale guard for presentation only. */
export async function protectedSaleLockedIds(
  host: SaleRecordsHost,
  principal: EnginePrincipal,
  model: string,
  rows: RecordRow[],
): Promise<string[]> {
  const binding = host.def.salePosting;
  if (!binding || rows.length === 0) return [];
  const { sale, line } = binding;
  if (model === sale.model)
    return rows.filter((row) => row[sale.gross] != null).map((row) => row.id);
  if (model !== line.model) return [];

  const parentOf = (row: RecordRow) => {
    const id = row[line.sale];
    return typeof id === 'string' && id ? id : undefined;
  };
  const ids = Array.from(
    new Set(rows.map(parentOf).filter((id) => id != null)),
  );
  if (!ids.length) return [];
  // Staff may read a line without its parent. Never reveal the state of a
  // parent the caller cannot read. A failed/missing read cannot offer edits.
  const parents = await host
    .listByIds(principal, sale.model, ids)
    .catch(() => []);
  const editable = new Set(
    parents
      .filter((parent) => parent[sale.gross] == null)
      .map((parent) => parent.id),
  );
  return rows.flatMap((row) => {
    const parent = parentOf(row);
    return parent && !editable.has(parent) ? [row.id] : [];
  });
}

export async function protectedSaleLocked(
  host: SaleRecordsHost,
  principal: EnginePrincipal,
  model: string,
  row: RecordRow,
): Promise<boolean> {
  return (
    (await protectedSaleLockedIds(host, principal, model, [row])).length > 0
  );
}
