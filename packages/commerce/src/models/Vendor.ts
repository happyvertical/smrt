/**
 * Vendor model - links to Profile with vendor-specific data
 * @packageDocumentation
 */

import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import { normalizePartyContacts } from '../party-contacts.js';
import {
  type PartyContact,
  type VendorOptions,
  VendorStatus,
} from '../types/index.js';

/**
 * Vendor represents the vendor/supplier role for a Profile.
 *
 * One Profile can have both Customer and Vendor records - e.g., a company
 * you both buy from and sell to.
 *
 * @example
 * ```typescript
 * const vendor = await vendors.create({
 *   profileId: 'profile-uuid',
 *   leadTimeDays: 14,
 *   minimumOrderAmount: 500,
 *   paymentTerms: 'Net 60'
 * });
 * ```
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  api: { include: ['list', 'get', 'create', 'update'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class Vendor extends SmrtObject {
  /**
   * Tenant ID for multi-tenant isolation
   * Nullable to support both tenant-scoped and global vendors
   */
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  /**
   * Reference to smrt-profiles Profile
   * Plain string for cross-package reference
   */
  @crossPackageRef('@happyvertical/smrt-profiles:Profile', {
    description:
      'Links this vendor to their profile record, where their name and contact details are kept.',
    descriptionKey: 'commerce.fields.vendor.profileid.description',
  })
  profileId: string = '';

  /**
   * Typical lead time in days for orders
   */
  @field({
    description:
      'How many days the vendor usually takes between your order and delivery.',
    descriptionKey: 'commerce.fields.vendor.leadtimedays.description',
  })
  leadTimeDays: number = 0;

  /**
   * Minimum order amount required, in **integer minor units** (cents,
   * satoshis). Compared against `Contract.totalAmount`, which is also minor
   * units (#2401).
   */
  @field({
    description: 'The smallest order the vendor will accept.',
    descriptionKey: 'commerce.fields.vendor.minimumorderamount.description',
    ui: { format: 'money' },
  })
  minimumOrderAmount: number = 0;

  /**
   * Payment terms for this vendor (e.g., "Net 60")
   */
  @field({
    description:
      'How long you have to pay this vendor, written the way you would say it, for example "Net 30".',
    descriptionKey: 'commerce.fields.vendor.paymentterms.description',
  })
  paymentTerms: string = '';

  /**
   * Default currency for transactions with this vendor
   */
  @field({
    description: 'The currency this vendor bills you in.',
    descriptionKey: 'commerce.fields.vendor.currency.description',
    ui: { widget: 'currency' },
  })
  currency: string = 'USD';

  /**
   * Supplier registration number.
   *
   * Sensitive for the same reason as a customer's tax ID: it is identifying
   * business information and must not enter generated list/search surfaces.
   */
  @field({
    sensitive: true,
    description: 'The vendor tax or VAT registration number kept on file.',
    descriptionKey: 'commerce.fields.vendor.taxid.description',
  })
  taxId: string = '';

  /** Tax code normally used for purchases from this vendor. */
  @foreignKey('TaxCode', {
    description: 'The tax code normally used when buying from this vendor.',
    descriptionKey: 'commerce.fields.vendor.defaulttaxcodeid.description',
  })
  defaultTaxCodeId: string = '';

  /**
   * Default contact email for orders
   */
  @field({
    description: 'The email address you normally use to reach this vendor.',
    descriptionKey: 'commerce.fields.vendor.defaultcontactemail.description',
    ui: { widget: 'email' },
  })
  defaultContactEmail: string = '';

  /**
   * Default contact phone for orders
   */
  @field({
    description: 'The phone number you normally use to reach this vendor.',
    descriptionKey: 'commerce.fields.vendor.defaultcontactphone.description',
    ui: { widget: 'phone' },
  })
  defaultContactPhone: string = '';

  /**
   * Vendor status
   */
  @field({
    description:
      'Whether you still buy from this vendor: active, inactive or suspended.',
    descriptionKey: 'commerce.fields.vendor.status.description',
  })
  status: VendorStatus = VendorStatus.ACTIVE;

  /**
   * Internal notes about this vendor
   */
  @field({
    description: 'Anything worth remembering about this vendor.',
    descriptionKey: 'commerce.fields.vendor.notes.description',
    ui: { widget: 'textarea' },
  })
  notes: string = '';

  /**
   * Per-currency payout destinations for this vendor.
   *
   * Stored as a JSON column. Keys are payout-rail-qualified currency codes —
   * the code must encode both the asset and the rail (e.g. `USDC-base`,
   * `USDC-solana`, `BTC`, `USD-stripe`, `USD-wire`). Values are whatever the
   * receiving rail needs as a destination (EVM address, BTC address, Stripe
   * Connect account id, IBAN, etc.).
   *
   * MVP shape: a flat map on the vendor row. A vendor with no entry for a
   * given currency cannot be paid in that currency — filtering is the
   * consumer's responsibility (the upstream `PaymentIntent` builder filters
   * `paymentOptions` at quote time against this map).
   *
   * Use {@link getPayoutAddress} for a `Map.get`-style lookup that returns
   * `undefined` for missing entries; direct property access is also fine.
   *
   * Sensitive (#1540): payout destinations are excluded from generated API/MCP
   * responses and rejected as a `where` filter key.
   */
  @field({
    sensitive: true,
    description: 'Where payments to this vendor should be sent.',
    descriptionKey: 'commerce.fields.vendor.payoutaddresses.description',
  })
  payoutAddresses: Record<string, string> = {};

  /**
   * People to reach at this vendor, stored as a JSON column (#3501). Write
   * form rows through `savePartyContacts()`; every save normalizes the shape.
   */
  @field({
    description:
      'The people you deal with at this vendor, with their role and how to reach them.',
    descriptionKey: 'commerce.fields.vendor.contacts.description',
  })
  contacts: PartyContact[] = [];

  constructor(options: VendorOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.profileId !== undefined) this.profileId = options.profileId;
    if (options.leadTimeDays !== undefined)
      this.leadTimeDays = options.leadTimeDays;
    if (options.minimumOrderAmount !== undefined)
      this.minimumOrderAmount = options.minimumOrderAmount;
    if (options.paymentTerms !== undefined)
      this.paymentTerms = options.paymentTerms;
    if (options.currency !== undefined) this.currency = options.currency;
    if (options.taxId !== undefined) this.taxId = options.taxId;
    if (options.defaultTaxCodeId !== undefined)
      this.defaultTaxCodeId = options.defaultTaxCodeId;
    if (options.defaultContactEmail !== undefined)
      this.defaultContactEmail = options.defaultContactEmail;
    if (options.defaultContactPhone !== undefined)
      this.defaultContactPhone = options.defaultContactPhone;
    if (options.status !== undefined) this.status = options.status;
    if (options.notes !== undefined) this.notes = options.notes;
    if (options.payoutAddresses !== undefined) {
      this.payoutAddresses = Vendor.normalizePayoutAddresses(
        options.payoutAddresses,
      );
    }
    if (options.contacts !== undefined)
      this.contacts = normalizePartyContacts(options.contacts);
  }

  /**
   * The framework's {@link SmrtObject.initialize} re-applies `options` keys on
   * top of constructor-set values so option data always wins over field
   * initializers. That means our constructor's normalization runs *before*
   * `initializePropertiesFromOptions` overwrites `payoutAddresses` with the
   * raw cloned value. Re-normalize once super has finished so consumers
   * who pass a string, a partially-typed map, or `null` end up with a
   * clean `Record<string, string>` before any save / read happens.
   */
  override async initialize(): Promise<this> {
    await super.initialize();
    this.payoutAddresses = Vendor.normalizePayoutAddresses(
      this.payoutAddresses as unknown,
    );
    this.contacts = normalizePartyContacts(this.contacts);
    return this;
  }

  /**
   * Save with a final normalization pass so direct field assignments
   * (`vendor.payoutAddresses = somethingFunny`) can't smuggle non-string
   * values into the persisted row.
   */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    this.payoutAddresses = Vendor.normalizePayoutAddresses(
      this.payoutAddresses as unknown,
    );
    this.contacts = normalizePartyContacts(this.contacts);
    return super.save(options) as Promise<this>;
  }

  /**
   * Check if vendor is active
   */
  isActive(): boolean {
    return this.status === VendorStatus.ACTIVE;
  }

  /**
   * Check if order meets minimum requirements
   */
  meetsMinimumOrder(amount: number): boolean {
    return amount >= this.minimumOrderAmount;
  }

  /**
   * Get the profile ID for external lookup.
   *
   * To get the actual Profile object, use the ProfileCollection from smrt-profiles:
   * ```typescript
   * const profiles = await ProfileCollection.create(options);
   * const profile = await profiles.get({ id: vendor.profileId });
   * ```
   *
   * @returns The profile ID or empty string if not set
   */
  getProfileId(): string {
    return this.profileId;
  }

  /**
   * Look up the payout destination for a single currency. Returns
   * `undefined` if the vendor has no entry for that currency — caller's
   * job to decide whether that means "skip the option" or "raise a
   * configuration error". The lookup is case-sensitive; the contract is
   * that the currency code passed in matches exactly what was stored
   * (`USDC-base`, not `usdc-base`).
   */
  getPayoutAddress(currency: string): string | undefined {
    const map = this.payoutAddresses;
    if (!map || typeof map !== 'object') return undefined;
    const value = (map as Record<string, unknown>)[currency];
    return typeof value === 'string' ? value : undefined;
  }

  /**
   * Set the payout destination for a single currency. Mutates the live
   * map and returns `this` for chaining. Use {@link clearPayoutAddress}
   * to remove a single entry.
   */
  setPayoutAddress(currency: string, destination: string): this {
    this.payoutAddresses = {
      ...(this.payoutAddresses ?? {}),
      [currency]: destination,
    };
    return this;
  }

  /**
   * Remove a single currency entry from the payout map. No-op if the
   * currency was already absent.
   */
  clearPayoutAddress(currency: string): this {
    if (!this.payoutAddresses || !(currency in this.payoutAddresses)) {
      return this;
    }
    const next = { ...this.payoutAddresses };
    delete next[currency];
    this.payoutAddresses = next;
    return this;
  }

  /**
   * Normalize an input value (object, pre-serialized JSON string, or
   * `null`/`undefined`) into a plain `Record<string, string>`. Used by
   * the constructor so consumers can pass either shape into
   * `VendorCollection.create({ payoutAddresses: ... })`.
   *
   * Non-string values inside an input object are silently dropped — a
   * `Record<string, string>` invariant is what consumers downstream
   * (`PaymentIntent` builders, payout SDK adapters) rely on.
   */
  private static normalizePayoutAddresses(
    value: unknown,
  ): Record<string, string> {
    if (value == null) return {};
    let parsed: unknown = value;
    if (typeof value === 'string') {
      try {
        parsed = JSON.parse(value);
      } catch {
        return {};
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [key, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[key] = v;
    }
    return out;
  }
}

export default Vendor;
