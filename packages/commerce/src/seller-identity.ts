/** Tenant-scoped commands for the seller details printed on invoices. */

import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { getTenantId } from '@happyvertical/smrt-tenancy';
import { TaxSettingsCollection } from './collections/TaxSettingsCollection.js';
import type { TaxRegistration, TaxSettings } from './models/TaxSettings.js';
import { MoneyValidationError } from './money.js';
import {
  resolveSellerSnapshot,
  type SellerSettingsFields,
  type SellerSnapshot,
} from './seller-snapshot.js';
import {
  type TenantMoneyRuntimeScope,
  withTenantMoneyRuntime,
} from './tenant-money-barrier.js';

/** A tenant's current seller details and tax registration numbers. */
export interface SellerIdentity extends SellerSnapshot {
  taxRegistrations: TaxRegistration[];
}

export interface GetSellerIdentityInput {
  db: DatabaseInterface;
  tenantId: string;
}

export interface SaveSellerIdentityInput
  extends GetSellerIdentityInput,
    Partial<SellerIdentity> {}

const COLUMNS: Record<keyof SellerSnapshot, keyof SellerSettingsFields> = {
  legalName: 'sellerLegalName',
  address: 'sellerAddress',
  email: 'sellerEmail',
  phone: 'sellerPhone',
  paymentInstructions: 'sellerPaymentInstructions',
};

function assertActiveTenant(tenantId: string): void {
  if (!tenantId || getTenantId() !== tenantId)
    throw new MoneyValidationError(
      'INVALID_MONEY_INPUT',
      'Seller identity requires its active principal tenant',
    );
}

/** Re-read under the held lock, so an outer scope's copy is never edited. */
async function currentSettings(
  scope: TenantMoneyRuntimeScope,
): Promise<TaxSettings> {
  const settings = await TaxSettingsCollection.create({ db: scope.db });
  return (await settings.getForTenant(scope.tenantId)) ?? scope.settings;
}

function identityOf(settings: TaxSettings): SellerIdentity {
  return {
    ...resolveSellerSnapshot(settings, ''),
    taxRegistrations: structuredClone(settings.taxRegistrations),
  };
}

/**
 * Read the active tenant's seller details. The host checks permissions first;
 * this only refuses a tenant other than the active one.
 */
export async function getSellerIdentity(
  input: GetSellerIdentityInput,
): Promise<SellerIdentity> {
  assertActiveTenant(input.tenantId);
  return withTenantMoneyRuntime(input.db, input.tenantId, async (scope) =>
    identityOf(await currentSettings(scope)),
  );
}

/**
 * Change the active tenant's seller details. An omitted detail keeps its
 * value, an empty string clears it, and `taxRegistrations` replaces the whole
 * list. Issued invoices keep the details they were issued with.
 */
export async function saveSellerIdentity(
  input: SaveSellerIdentityInput,
): Promise<SellerIdentity> {
  assertActiveTenant(input.tenantId);
  return withTenantMoneyRuntime(input.db, input.tenantId, async (scope) => {
    const settings = await currentSettings(scope);
    for (const detail of Object.keys(COLUMNS) as (keyof SellerSnapshot)[]) {
      const value = input[detail];
      if (value !== undefined) settings[COLUMNS[detail]] = value;
    }
    if (input.taxRegistrations !== undefined)
      settings.taxRegistrations = structuredClone(input.taxRegistrations);
    await settings.save();
    return identityOf(settings);
  });
}
