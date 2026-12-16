import { error } from '@sveltejs/kit';
import { orderDetail } from './order-detail.js';
import { loadCookbookModelPage } from '@happyvertical/smrt-template-sveltekit/host/server';
import { nativePage } from '../../../../../lib/native-operations/paging.js';
import { scopeModels } from '../../../../../lib/native-operations/profile-models.js';
import type { PageServerLoad } from './$types';

const projections: Readonly<Record<string, readonly [string, string][]>> = {
  [scopeModels.catalogProduct]: [['name', 'Product']],
  [scopeModels.product]: [['name', 'Stock product']],
  [scopeModels.vendor]: [['profileId', 'Vendor'], ['currency', 'Billing currency']],
  [scopeModels.order]: [['reference', 'Sale'], ['status', 'Status'], ['totalAmount', 'Total']],
  [scopeModels.purchaseOrder]: [['reference', 'Purchase order'], ['status', 'Status'], ['totalAmount', 'Total']],
  [scopeModels.line]: [['description', 'Order line'], ['quantity', 'Quantity'], ['unit', 'Unit']],
  [scopeModels.level]: [['skuId', 'Product'], ['locationId', 'Location'], ['state', 'State'], ['qty', 'Quantity'], ['unit', 'Unit']],
  [scopeModels.movement]: [['skuId', 'Product'], ['locationId', 'Location'], ['qty', 'Change'], ['reasonCode', 'Reason'], ['fromState', 'From'], ['toState', 'To'], ['occurredAt', 'Effective date'], ['note', 'Reference or note']],
};

export const load: PageServerLoad = async (event) => {
  const page = await loadCookbookModelPage(event);
  if (!page.readOnly) return { ...page, protectedView: null };
  const { host } = await import('#lib/server/smrt.js');
  const surface = host.recipeSurfaces;
  if (!surface) return { ...page, protectedView: null };
  // Cooked subclasses use an application-qualified row identity. The checked
  // navigation entry retains the package route, which selects the static view.
  const routeModel = `@happyvertical/smrt-${event.params.pkg}:${event.params.model}`;
  const model = Object.hasOwn(projections, routeModel) ? routeModel : page.entry.model;
  const isOrder = model === scopeModels.order || model === scopeModels.purchaseOrder;
  const backHref = event.url.pathname;
  const historyLink = model === scopeModels.order && ((await event.parent()).cookbookApp?.cookbook.recipes ?? []).includes('commerce.historical-sales');
  if (isOrder && page.recordId) {
    const record = await surface.modelRecord(model, page.recordId, event.locals);
    if (!record) error(404, 'Order not found.');
    const purchase = model === scopeModels.purchaseOrder;
    const partyModel = purchase ? scopeModels.vendor : scopeModels.customer;
    const partyId = record[purchase ? 'vendorId' : 'customerId'];
    const party = typeof partyId === 'string' ? await surface.modelRecord(partyModel, partyId, event.locals) : null;
    const profile = typeof party?.profileId === 'string' ? await surface.modelRecord(scopeModels.profile, party.profileId, event.locals) : null;
    const lines = await surface.modelChildren(scopeModels.line, 'contractId', record.id, event.locals);
    return { ...page, protectedView: null, orderDetail: orderDetail(record, lines, typeof profile?.name === 'string' ? profile.name : null, purchase), backHref, historyLink };
  }
  const paging = nativePage(event.url);
  const paged = await surface.modelPage(model, event.locals, paging.page, paging.search);
  const { more, searchable } = paged;
  // The unit is the owner-approved stock unit; Inventory itself stores none.
  const units = model === scopeModels.level
    ? await surface.stockUnits(event.locals, paged.rows.flatMap((row) => typeof row.skuId === 'string' ? [row.skuId] : []))
    : null;
  const rows: typeof paged.rows = units ? paged.rows.map((row): (typeof paged.rows)[number] => ({ ...row, ...(units.has(String(row.skuId)) ? { unit: units.get(String(row.skuId))! } : {}) })) : paged.rows;
  const columns = (projections[model] ?? []).filter(([field]) => rows.some((row) => Object.hasOwn(row, field)));
  const options = new Map<string, Map<string, string>>();
  for (const [field, model] of [['skuId', scopeModels.product], ['locationId', scopeModels.location], ['profileId', scopeModels.profile]]) {
    if (columns.some(([key]) => field === key)) {
      const ids = rows.flatMap((row) => typeof row[field] === 'string' && row[field] ? [row[field]] : []);
      const labelField = surface.referenceLabelField(model);
      if (!labelField) continue;
      const labels = await surface.modelRowsByIds(model, event.locals, ids);
      options.set(field, new Map(labels.flatMap((row) => {
        const label = row[labelField];
        return typeof label === 'string' ? [[row.id, label]] : [];
      })));
    }
  }
  const canSetUpRecords = model === scopeModels.catalogProduct || model === scopeModels.product || model === scopeModels.vendor;
  const setupLink = canSetUpRecords && (await event.fetch('/api/recipes/approval')).ok
    ? (await import('../../../../../lib/server/native-recipes.js')).nativeRecordSetupLink(model, (await event.parent()).cookbookApp?.cookbook.recipes ?? [])
    : null;
  return {
    ...page,
    protectedView: {
      paging: { ...paging, more, searchable },
      setupLink,
      historyLink,
      isOrder,
      backHref,
      columns: columns.map(([, label]) => label),
      rows: rows.filter((row) => model !== scopeModels.vendor || options.get('profileId')?.has(String(row.profileId ?? ''))).map((row) => ({ id: row.id, values: columns.map(([field]) => {
        const value = String(row[field] ?? '');
        const lookup = options.get(field);
        if (model === scopeModels.movement && field === 'occurredAt' && value) {
          return { text: value.slice(0, 10) };
        }
        if (model === scopeModels.movement && field === 'qty' && value) {
          const direction = row.fromState && !row.toState ? '−' : row.toState && !row.fromState ? '+' : '';
          return { text: `${direction}${value}` };
        }
        if (field === 'totalAmount' && value && typeof row.currency === 'string' && Number.isSafeInteger(Number(value))) {
          return { text: value, amount: Number(value), currency: row.currency };
        }
        return { text: lookup ? lookup.get(value) ?? '' : value };
      }) })),
    },
  };
};
