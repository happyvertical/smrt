import {
  field,
  foreignKey,
  SmrtObject,
  type SmrtSaveOptions,
  smrt,
} from '@happyvertical/smrt-core';
import {
  getTenantId,
  TenantScoped,
  tenantId,
} from '@happyvertical/smrt-tenancy';
import { normalizeSellerDetail } from '../seller-snapshot.js';
import type { TaxSettingsOptions } from '../types/index.js';

export interface TaxRegistration {
  taxComponentId: string;
  number: string;
  label: string;
}

/** Tenant-level tax defaults, registration numbers and seller details. */
@TenantScoped({ mode: 'required' })
@smrt({
  conflictColumns: ['tenant_id'],
  api: {
    include: ['get', 'create', 'update'],
    writable: [
      'defaultSalesTaxCodeId',
      'defaultPurchaseTaxCodeId',
      'defaultLineAmountType',
      'taxRoundingScope',
      'taxRegistrations',
      'sellerLegalName',
      'sellerAddress',
      'sellerEmail',
      'sellerPhone',
      'sellerPaymentInstructions',
    ],
  },
  mcp: { include: ['get'] },
  cli: { skipApiCheck: true },
})
export class TaxSettings extends SmrtObject {
  @tenantId()
  tenantId = '';

  @foreignKey('TaxCode', {
    description: 'The default tax code for sales documents.',
    descriptionKey:
      'commerce.fields.taxsettings.defaultsalestaxcodeid.description',
  })
  defaultSalesTaxCodeId = '';

  @foreignKey('TaxCode', {
    description: 'The default tax code for purchase documents.',
    descriptionKey:
      'commerce.fields.taxsettings.defaultpurchasetaxcodeid.description',
  })
  defaultPurchaseTaxCodeId = '';

  @field({
    description:
      'Whether new document amounts are exclusive, inclusive or out of scope.',
    descriptionKey:
      'commerce.fields.taxsettings.defaultlineamounttype.description',
  })
  defaultLineAmountType: 'exclusive' | 'inclusive' | 'none' = 'exclusive';

  @field({
    description: 'Whether components round per line or per document.',
    descriptionKey: 'commerce.fields.taxsettings.taxroundingscope.description',
  })
  taxRoundingScope: 'line' | 'document' = 'line';

  /** Stored JSON is guarded through the typed accessor below. */
  taxRegistrationsJson = '[]';

  @field({
    sensitive: true,
    transient: true,
    description:
      'Registration numbers by tax component, for issued-document snapshots.',
    descriptionKey: 'commerce.fields.taxsettings.taxregistrations.description',
  })
  get taxRegistrations(): TaxRegistration[] {
    try {
      const value: unknown = JSON.parse(this.taxRegistrationsJson);
      if (!Array.isArray(value)) return [];
      return value.filter(
        (entry): entry is TaxRegistration =>
          !!entry &&
          typeof entry === 'object' &&
          typeof (entry as TaxRegistration).taxComponentId === 'string' &&
          typeof (entry as TaxRegistration).number === 'string' &&
          typeof (entry as TaxRegistration).label === 'string',
      );
    } catch {
      return [];
    }
  }

  set taxRegistrations(value: TaxRegistration[] | string) {
    this.taxRegistrationsJson =
      typeof value === 'string' ? value : JSON.stringify(value);
  }

  @field({
    description: 'The legal name printed on invoices.',
    descriptionKey: 'commerce.fields.taxsettings.sellerlegalname.description',
  })
  sellerLegalName: string = '';

  @field({
    description: 'The business address printed on invoices.',
    descriptionKey: 'commerce.fields.taxsettings.selleraddress.description',
    ui: { widget: 'textarea' },
  })
  sellerAddress: string = '';

  @field({
    description: 'The contact email printed on invoices.',
    descriptionKey: 'commerce.fields.taxsettings.selleremail.description',
  })
  sellerEmail: string = '';

  @field({
    description: 'The contact phone number printed on invoices.',
    descriptionKey: 'commerce.fields.taxsettings.sellerphone.description',
  })
  sellerPhone: string = '';

  @field({
    description:
      'How customers should pay, unless an invoice has its own instructions.',
    descriptionKey:
      'commerce.fields.taxsettings.sellerpaymentinstructions.description',
    ui: { widget: 'textarea' },
  })
  sellerPaymentInstructions: string = '';

  constructor(options: TaxSettingsOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.defaultSalesTaxCodeId !== undefined)
      this.defaultSalesTaxCodeId = options.defaultSalesTaxCodeId;
    if (options.defaultPurchaseTaxCodeId !== undefined)
      this.defaultPurchaseTaxCodeId = options.defaultPurchaseTaxCodeId;
    if (options.defaultLineAmountType !== undefined)
      this.defaultLineAmountType = options.defaultLineAmountType;
    if (options.taxRoundingScope !== undefined)
      this.taxRoundingScope = options.taxRoundingScope;
    if (options.taxRegistrations !== undefined)
      this.taxRegistrations = structuredClone(options.taxRegistrations);
    if (options.sellerLegalName !== undefined)
      this.sellerLegalName = options.sellerLegalName;
    if (options.sellerAddress !== undefined)
      this.sellerAddress = options.sellerAddress;
    if (options.sellerEmail !== undefined)
      this.sellerEmail = options.sellerEmail;
    if (options.sellerPhone !== undefined)
      this.sellerPhone = options.sellerPhone;
    if (options.sellerPaymentInstructions !== undefined)
      this.sellerPaymentInstructions = options.sellerPaymentInstructions;
  }

  override async save(options?: SmrtSaveOptions): Promise<this> {
    if (
      !['exclusive', 'inclusive', 'none'].includes(this.defaultLineAmountType)
    )
      throw new Error('Tax settings defaultLineAmountType is invalid');
    if (!['line', 'document'].includes(this.taxRoundingScope))
      throw new Error('Tax settings taxRoundingScope is invalid');
    this.sellerLegalName = normalizeSellerDetail(
      'legalName',
      this.sellerLegalName,
    );
    this.sellerAddress = normalizeSellerDetail('address', this.sellerAddress);
    this.sellerEmail = normalizeSellerDetail('email', this.sellerEmail);
    this.sellerPhone = normalizeSellerDetail('phone', this.sellerPhone);
    this.sellerPaymentInstructions = normalizeSellerDetail(
      'paymentInstructions',
      this.sellerPaymentInstructions,
    );
    const registrations = this.parsedRegistrations();
    if (!registrations)
      throw new Error('Tax registrations must be a valid JSON array');
    if (
      registrations.some(
        (entry) =>
          !entry.taxComponentId || !entry.number.trim() || !entry.label.trim(),
      )
    )
      throw new Error('Tax registrations require component, number and label');
    // A tenant's first settings row must not adopt documents an earlier
    // version wrote: that tenant needs the upgrade, not fresh defaults.
    // The tenant may still be empty here: tenancy stamps it during save.
    const firstTenant = this.isPersisted
      ? ''
      : this.tenantId || getTenantId() || '';
    if (firstTenant) {
      const { assertTenantMoneyCurrent } = await import('../upgrade/detect.js');
      await assertTenantMoneyCurrent(this.db, firstTenant);
    }
    return this.withTransaction(async () => {
      const { TaxCodeCollection } = await import(
        '../collections/TaxCodeCollection.js'
      );
      const { TaxComponentCollection } = await import(
        '../collections/TaxComponentCollection.js'
      );
      const codes = await TaxCodeCollection.create({ db: this.db });
      const components = await TaxComponentCollection.create({ db: this.db });
      for (const id of [
        this.defaultSalesTaxCodeId,
        this.defaultPurchaseTaxCodeId,
      ].filter(Boolean)) {
        const code = await codes.get({ id }, { cache: false });
        if (!code || code.tenantId !== this.tenantId)
          throw new Error(
            'Tax setting default codes must belong to its tenant',
          );
      }
      for (const registration of registrations) {
        const component = await components.get(
          { id: registration.taxComponentId },
          { cache: false },
        );
        if (!component || component.tenantId !== this.tenantId)
          throw new Error(
            'Tax setting registrations must belong to its tenant',
          );
      }
      return (await super.save(options)) as this;
    });
  }

  private parsedRegistrations(): TaxRegistration[] | null {
    try {
      const value: unknown = JSON.parse(this.taxRegistrationsJson);
      if (!Array.isArray(value)) return null;
      if (
        value.some(
          (entry) =>
            !entry ||
            typeof entry !== 'object' ||
            typeof (entry as TaxRegistration).taxComponentId !== 'string' ||
            typeof (entry as TaxRegistration).number !== 'string' ||
            typeof (entry as TaxRegistration).label !== 'string',
        )
      )
        return null;
      return value as TaxRegistration[];
    } catch {
      return null;
    }
  }
}
