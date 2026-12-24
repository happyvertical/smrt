import { error } from '@sveltejs/kit';
import { orderDetail } from './order-detail.js';
import { loadCookbookModelPage } from '@happyvertical/smrt-template-sveltekit/host/server';
import { nativePage } from '../../../../../lib/native-operations/paging.js';
import { approvedOperationForms } from '../../../../../lib/native-operations/forms.js';
import { referenceLabels, scopeModels } from '../../../../../lib/native-operations/profile-models.js';
import type { ListCell } from '../../../../../lib/native-operations/list.js';
import type { PageServerLoad } from './$types';

type Kind = 'text' | 'number' | 'money' | 'date' | 'moment' | 'status' | 'state' | 'reason';
type Column = { id: string; field: string; label: string; kind: Kind };
const column = (field: string, label: string, kind: Kind = 'text'): Column => ({ id: field, field, label, kind });

const projections: Readonly<Record<string, readonly Column[]>> = {
  [scopeModels.catalogProduct]: [column('name', 'cookbook.list.product')],
  [scopeModels.product]: [column('name', 'cookbook.list.product')],
  [scopeModels.vendor]: [column('profileId', 'cookbook.list.vendor'), column('currency', 'cookbook.list.currency')],
  [scopeModels.order]: [column('reference', 'cookbook.list.sale'), column('customerId', 'cookbook.list.customer'), column('createdAt', 'cookbook.list.date', 'moment'), column('status', 'cookbook.list.status', 'status'), column('totalAmount', 'cookbook.list.total', 'money')],
  [scopeModels.purchaseOrder]: [column('reference', 'cookbook.list.purchase'), column('vendorId', 'cookbook.list.vendor'), column('createdAt', 'cookbook.list.date', 'moment'), column('status', 'cookbook.list.status', 'status'), column('totalAmount', 'cookbook.list.total', 'money')],
  [scopeModels.line]: [column('description', 'cookbook.list.line'), column('quantity', 'cookbook.list.quantity', 'number'), column('unit', 'cookbook.list.unit')],
  [scopeModels.level]: [column('skuId', 'cookbook.list.product'), column('locationId', 'cookbook.list.location'), column('state', 'cookbook.list.state', 'state'), column('qty', 'cookbook.list.quantity', 'number'), column('unit', 'cookbook.list.unit')],
  [scopeModels.movement]: [column('occurredAt', 'cookbook.list.date', 'date'), column('skuId', 'cookbook.list.product'), column('qty', 'cookbook.list.change', 'number'), column('reasonCode', 'cookbook.list.reason', 'reason'), column('locationId', 'cookbook.list.location'), column('note', 'cookbook.list.note')],
};
/** The task that adds to each list, first choice first. */
const listTasks: Readonly<Record<string, readonly string[]>> = {
  [scopeModels.order]: ['createDraftOrder', 'postMarketSale'],
  [scopeModels.purchaseOrder]: ['createDraftPurchaseOrder', 'receiveStockedPurchaseLine'],
  [scopeModels.level]: ['postCorrection', 'postReceipt'],
  [scopeModels.movement]: ['postReceipt', 'postCorrection'],
};
/** Fields that hold another record's id, and what that record is. */
const linked: Readonly<Record<string, string>> = {
  skuId: scopeModels.product,
  locationId: scopeModels.location,
  profileId: scopeModels.profile,
  customerId: scopeModels.customer,
  vendorId: scopeModels.vendor,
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
  // Past sales can be imported before recording is turned on, so ask for them
  // instead of relying on the feature being listed as active.
  const historyLink = model === scopeModels.order && (
    ((await event.parent()).cookbookApp?.cookbook.recipes ?? []).includes('commerce.historical-sales') ||
    !!(await host.workbookImport?.historyList({ event }).catch(() => null))?.sales.length
  );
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
  // A stock row holds the product's id, so a name is looked up first.
  const byProduct = model === scopeModels.level || model === scopeModels.movement;
  const products = byProduct && paging.search ? await surface.modelPage(scopeModels.product, event.locals, 1, paging.search) : null;
  const paged = products && !products.rows.length
    ? { rows: [], more: false, searchable: true }
    : await surface.modelPage(model, event.locals, paging.page, byProduct ? '' : paging.search,
        products ? { field: 'skuId', values: products.rows.map(({ id }) => id) } : undefined);
  const { more } = paged;
  const searchable = byProduct ? true : paged.searchable;
  // The unit is the owner-approved stock unit; Inventory itself stores none.
  const units = model === scopeModels.level
    ? await surface.stockUnits(event.locals, paged.rows.flatMap((row) => typeof row.skuId === 'string' ? [row.skuId] : []))
    : null;
  const rows: typeof paged.rows = units ? paged.rows.map((row): (typeof paged.rows)[number] => ({ ...row, ...(units.has(String(row.skuId)) ? { unit: units.get(String(row.skuId))! } : {}) })) : paged.rows;
  const columns = (projections[model] ?? []).filter(({ field }) => rows.some((row) => Object.hasOwn(row, field)));
  /** Names for the records these ids point at; a customer or vendor is named by its profile. */
  async function names(target: string, ids: readonly string[]): Promise<Map<string, string>> {
    const found = ids.length ? await surface!.modelRowsByIds(target, event.locals, [...new Set(ids)]) : [];
    const relation = Object.hasOwn(referenceLabels, target) ? referenceLabels[target] : undefined;
    const field = relation?.field ?? surface!.referenceLabelField(target);
    if (!field) return new Map();
    const values = found.flatMap((row) => typeof row[field] === 'string' && row[field] ? [[row.id, row[field]] as const] : []);
    if (!relation) return new Map(values);
    const parents = await names(relation.model, values.map(([, id]) => id));
    return new Map(values.flatMap(([id, parent]) => parents.has(parent) ? [[id, parents.get(parent)!] as const] : []));
  }
  const options = new Map(await Promise.all(columns.filter(({ field }) => Object.hasOwn(linked, field)).map(async ({ field }) => [
    field,
    await names(linked[field], rows.flatMap((row) => typeof row[field] === 'string' && row[field] ? [row[field]] : [])),
  ] as const)));
  const canSetUpRecords = model === scopeModels.catalogProduct || model === scopeModels.product || model === scopeModels.vendor;
  const { cookbookApp, phonePages } = await event.parent();
  const recipes = cookbookApp?.cookbook.recipes ?? [];
  const canReview = (await event.fetch('/api/recipes/approval')).ok;
  const setupLink = canSetUpRecords && canReview && !phonePages
    ? (await import('../../../../../lib/server/native-recipes.js')).nativeRecordSetupLink(model, recipes)
    : null;
  const { nativeOperationForms } = await import('../../../../../lib/server/native-recipes.js');
  const forms = approvedOperationForms(await surface.definitions(event.locals), nativeOperationForms).map(({ form }) => form);
  const wanted = listTasks[model] ?? [];
  const tasks = wanted.flatMap((operation) => forms.filter((form) => form.operation === operation)).map((form) => ({
    title: form.title,
    href: `/operations/${encodeURIComponent(form.recipeId)}/${encodeURIComponent(form.operation)}`,
  }));
  const visible = rows.filter((row) => model !== scopeModels.vendor || options.get('profileId')?.has(String(row.profileId ?? '')));
  return {
    ...page,
    protectedView: {
      paging: { ...paging, more, searchable },
      setupLink,
      tasks,
      // Nothing can be recorded here until the owner turns recording on.
      turnOnHref: wanted.length && !tasks.length && canReview ? '/operations/review' : null,
      historyLink,
      isOrder,
      backHref,
      columns,
      rows: visible.map((row) => ({ id: row.id, cells: Object.fromEntries(columns.map(({ field, kind }) => {
        const value = String(row[field] ?? '');
        const lookup = options.get(field);
        if (kind === 'money') {
          return [field, value && typeof row.currency === 'string' && Number.isSafeInteger(Number(value))
            ? { text: value, amount: Number(value), currency: row.currency }
            : { text: '' }];
        }
        if (model === scopeModels.movement && field === 'qty' && value) {
          return [field, { text: value, direction: row.fromState && !row.toState ? '−' : row.toState && !row.fromState ? '+' : '' }];
        }
        // An unnamed order is still openable, so it keeps a short handle.
        if (isOrder && field === 'reference' && !value.trim()) return [field, { text: `#${row.id.slice(0, 8)}` }];
        return [field, { text: lookup ? lookup.get(value) ?? '' : value }];
      })) as Record<string, ListCell> })),
    },
  };
};
