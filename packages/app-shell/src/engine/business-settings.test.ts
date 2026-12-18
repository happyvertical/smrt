import { expect, it } from 'vitest';
import {
  businessSettingRequirements,
  getBusinessSettings,
  isBusinessSettingsPatch,
  mergeBusinessSettingValues,
  missingApplySettings,
  workbookSettingRequirements,
} from './business-settings.ts';
import { EMPTY_APP, validate } from './definition.ts';

const sales = { id: 'commerce.sales', version: 1 };
const purchase = { id: 'commerce.purchase-order', version: 1 };

it('deduplicates owner identity requirements across versioned recipe fragments', () => {
  const fields = businessSettingRequirements([sales, purchase]);
  expect(fields.filter(({ key }) => key === 'organizationName')).toEqual([
    {
      key: 'organizationName',
      owner: 'owner',
      scope: 'app',
      requiredAt: 'apply',
      sources: ['owner', 'confirmed-setting'],
      uses: [
        'draft-invoice',
        'issue-invoice',
        'draft-purchase-order',
        'issue-purchase-order',
      ],
    },
  ]);
  expect(missingApplySettings(fields)).toEqual([
    'organizationName',
    'organizationAddress',
  ]);
  expect(
    missingApplySettings(fields, {
      organizationName: 'Test farm',
      organizationAddress: '1 Market Rd',
    }),
  ).toEqual([]);
  expect(fields.find(({ key }) => key === 'invoiceTax')?.requiredAt).toBe(
    'issue',
  );
  expect(
    workbookSettingRequirements({
      businessSetupVersion: 1,
      proposal: {
        recipeRefs: [
          { id: 'contacts', version: 1 },
          { ...sales, version: 0 },
        ],
      },
    }),
  ).toEqual([]);
  expect(
    workbookSettingRequirements({ proposal: { recipeRefs: [sales] } }),
  ).toEqual([]);
});

it('preserves unknown, derives no tax or identity, and validates explicit owner values', () => {
  expect(validate(EMPTY_APP)).toEqual([]);
  expect(getBusinessSettings(EMPTY_APP)).toBeUndefined();
  expect(
    mergeBusinessSettingValues(
      { invoiceTax: { mode: 'none' }, organizationName: 'Keeper' },
      {
        organizationName: ' Owner choice ',
        invoiceTax: null,
      },
    ),
  ).toEqual({ organizationName: 'Owner choice' });
  expect(
    isBusinessSettingsPatch({
      invoiceTax: { mode: 'none' },
      invoiceDueDays: 0,
    }),
  ).toBe(true);
  expect(
    isBusinessSettingsPatch({ invoiceTax: { mode: 'none', basisPoints: 123 } }),
  ).toBe(false);
  expect(
    isBusinessSettingsPatch({ invoiceTax: { mode: 'rate', basisPoints: -1 } }),
  ).toBe(false);
  expect(isBusinessSettingsPatch({ organizationName: '  ' })).toBe(false);
  expect(isBusinessSettingsPatch({ businessId: 'foreign' })).toBe(false);
  expect(
    isBusinessSettingsPatch({
      purchaseOrderNumbering: {
        prefix: 'PO',
        includeYear: false,
        padding: 4,
        startAt: 1,
        allowManual: true,
      },
    }),
  ).toBe(true);
});
