/**
 * Assembly — the product that is made, the counterpart to `Material` (the
 * product that is consumed).
 *
 * A single-table-inheritance subtype of `@happyvertical/smrt-products`
 * `Product`: assembly rows live in the shared `products` table with
 * `productType: 'assembly'` and `_meta_type:
 * '@happyvertical/smrt-manufacturing:Assembly'`. Its own fields are
 * ordinary columns that this package adds to that table.
 *
 * Everything else comes from a neighbour and is deliberately not repeated
 * here:
 *
 * - name, description, price, category and tags from `Product`;
 * - part number, barcode and stock from its `Sku` (`smrt-products`) and the
 *   stock levels in `smrt-inventory`;
 * - what it is made of from its {@link BillOfMaterials} and {@link BomLine}s;
 * - specs, plans and drawings from `ProductAsset` links.
 *
 * **Nesting lives in the bill, not on the assembly.** A sub-assembly is a
 * bill line whose component SKU belongs to another `Assembly`; there is no
 * children list to keep in sync. Use {@link AssemblyService.resolveComponent}
 * to tell a sub-assembly from a material or a bought item.
 *
 * @packageDocumentation
 */

import {
  field,
  foreignKey,
  smrt,
  ValidationError,
} from '@happyvertical/smrt-core';
import {
  Product,
  type ProductOptions,
  ProductType,
} from '@happyvertical/smrt-products/models';
import { TenantScoped } from '@happyvertical/smrt-tenancy';
import { Operation } from './Operation.js';

/**
 * Options accepted by the {@link Assembly} constructor.
 */
export interface AssemblyOptions extends ProductOptions {
  estimatedLabourMinutes?: number;
  defaultOperationId?: string | null;
  partReference?: string;
}

// `@TenantScoped` is registered per concrete STI subclass and must be
// repeated from `Product` (see `Material`) so assembly reads stay
// tenant-filtered. Unset `api`/`mcp`/`cli`/`sensitive` exposure does inherit
// from `Product` via `inheritSubclassExposure`, and is stated explicitly here
// as clear surface documentation (CRUD without delete over REST, read-only
// over MCP).
@TenantScoped({ mode: 'optional' })
@smrt({
  api: {
    include: ['list', 'get', 'create', 'update'], // no delete, matches Product
  },
  mcp: {
    include: ['list', 'get'], // read-only AI tools, matches Product
  },
  cli: { skipApiCheck: true },
})
export class Assembly extends Product {
  override productType: ProductType = ProductType.ASSEMBLY;

  /**
   * Labour to build one unit, in whole minutes. A planning estimate until
   * routing steps (smrt#3445) provide labour per operation; `0` means not
   * estimated.
   */
  @field({ description: 'About how many minutes it takes to make one.' })
  estimatedLabourMinutes: number = 0;

  /**
   * The {@link Operation} that work on this assembly is booked to by
   * default, or `null` for none. `RESTRICT`, like `RoutingStep.operationId`:
   * operations are retired, never deleted.
   */
  @field({ description: 'The kind of work usually booked to this assembly.' })
  @foreignKey(Operation, { nullable: true, onDelete: 'RESTRICT' })
  defaultOperationId: string | null = null;

  /**
   * The organization's own drawing or part number for this assembly,
   * alongside (not instead of) the SKU code.
   */
  @field({ description: 'Your own drawing or part number for this assembly.' })
  partReference: string = '';

  constructor(options: AssemblyOptions = {}) {
    super(options);
    if (options.estimatedLabourMinutes !== undefined)
      this.estimatedLabourMinutes = options.estimatedLabourMinutes;
    if (options.defaultOperationId !== undefined)
      this.defaultOperationId = options.defaultOperationId;
    if (options.partReference !== undefined)
      this.partReference = options.partReference;
  }

  /**
   * Refuses a labour estimate that is not a whole number of minutes of zero
   * or more, on every save (generated REST and collection writes included).
   */
  protected override async validateBeforeSave(): Promise<void> {
    await super.validateBeforeSave();
    const minutes = this.estimatedLabourMinutes;
    if (!Number.isSafeInteger(minutes) || minutes < 0) {
      throw ValidationError.invalidValue(
        'estimatedLabourMinutes',
        minutes,
        'a whole number of minutes, zero or more',
      );
    }
  }
}
