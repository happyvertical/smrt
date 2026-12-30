import type { OrderRow } from './order-detail.js';

export interface ProductItem {
  id: string;
  name: string;
  code: string | null;
  hidden: boolean;
  unit: string | null;
  /** Stock was counted in this unit, so it can no longer change. */
  unitLocked: boolean;
  tasks: readonly { title: string; href: string }[];
}

/** A product as its owner knows it: the items stock counts, usually just one. */
export function productDetail(
  name: string,
  items: readonly OrderRow[],
  known: (
    id: string,
    hidden: boolean,
  ) => Pick<ProductItem, 'unit' | 'unitLocked' | 'tasks'>,
) {
  return {
    name,
    items: items.map((row): ProductItem => {
      const hidden = row.active === false;
      return {
        id: row.id,
        name: typeof row.name === 'string' && row.name.trim() ? row.name : name,
        code: typeof row.code === 'string' && row.code ? row.code : null,
        hidden,
        ...known(row.id, hidden),
      };
    }),
  };
}
export type ProductDetail = ReturnType<typeof productDetail>;
