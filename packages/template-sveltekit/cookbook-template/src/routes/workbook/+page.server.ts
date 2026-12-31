import { OperationError } from '@happyvertical/smrt-core/operation-surface';
import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import {
  NATIVE_WORKBOOK_MAX_BYTES,
  type NativeWorkbookMapping,
  type NativeWorkbookPreview,
  type WorkbookDecisions,
  type WorkbookMappedValue,
  workbookNameKey,
} from '@happyvertical/smrt-template-sveltekit/host/workbook';
import { error, fail, redirect } from '@sveltejs/kit';
import { host } from '#lib/server/smrt.js';
import type { Actions, PageServerLoad } from './$types';

type ActionEvent = Parameters<Actions[string]>[0];
type Service = NonNullable<typeof host.workbookImport>;
type Uploaded = NonNullable<Awaited<ReturnType<Service['loadUpload']>>>;

function service() {
  if (!host.workbookImport) error(404);
  return host.workbookImport;
}

function query(entries: {
  upload?: string;
  proposal?: string;
  refresh?: boolean;
}) {
  const params = new URLSearchParams();
  if (entries.upload) params.set('upload', entries.upload);
  if (entries.proposal) params.set('proposal', entries.proposal);
  if (entries.refresh) params.set('refresh', '1');
  return '/workbook' + (params.size ? '?' + params : '');
}

function requiredId(value: string | null) {
  if (!value || !/^[\w-]{1,128}$/.test(value)) error(400);
  return value;
}

function onboardingLink(
  upload: string | undefined,
  proposal: string | undefined,
  completed: boolean,
) {
  const params = new URLSearchParams();
  if (upload) params.set('workbook', upload);
  if (proposal) params.set('workbookProposal', proposal);
  if (completed) params.set('restart', '1');
  return '/onboarding' + (params.size ? '?' + params : '');
}

function onboardingFinished(state: unknown) {
  return (
    !!state &&
    typeof state === 'object' &&
    'completed' in state &&
    state.completed === true &&
    'rerunning' in state &&
    state.rerunning === false &&
    'step' in state &&
    state.step === 'done'
  );
}

function failure(cause: unknown, values?: Record<string, string>) {
  if (cause instanceof OperationError) {
    const proposal =
      'proposalId' in cause &&
      typeof cause.proposalId === 'string' &&
      /^[\w-]{1,128}$/.test(cause.proposalId)
        ? cause.proposalId
        : undefined;
    return fail(cause.status, {
      message: cause.message,
      values,
      showSavedImports: cause.code === 'conflict',
      recoveryHref: proposal ? query({ proposal }) : null,
    });
  }
  throw cause;
}

function regionsFor(inspection: Uploaded['inspection']) {
  return inspection.sheets.flatMap((sheet) =>
    sheet.regions.flatMap((region) =>
      region.headerRows.map((headerRow) => ({
        key: JSON.stringify([sheet.name, headerRow]),
        sheet: sheet.name,
        headerRow,
        columns: region.columns.map(({ column, header }) => ({
          column,
          header,
        })),
      })),
    ),
  );
}

class MappingError extends Error {}

function readMapping(
  upload: Uploaded,
  values: Record<string, string>,
): NativeWorkbookMapping {
  const regions = regionsFor(upload.inspection);
  function roleRegion(role: 'opening' | 'sales') {
    const key = values[role + '.region'];
    if (!key) return undefined;
    const region = regions.find((entry) => entry.key === key);
    if (!region) throw new MappingError();
    return region;
  }
  function roleFields(
    role: 'opening' | 'sales',
    region: NonNullable<ReturnType<typeof roleRegion>>,
  ) {
    function column(key: string, required: true): number;
    function column(key: string, required?: false): number | undefined;
    function column(key: string, required = false) {
      const selection = values[role + '.' + key];
      if (!selection && !required) return undefined;
      const column = Number(selection);
      if (!region.columns.some((candidate) => candidate.column === column))
        throw new MappingError();
      return column;
    }
    function mapped(key: string): WorkbookMappedValue {
      if (values[role + '.' + key] !== 'value')
        return { column: column(key, true) };
      const value = values[role + '.' + key + '.value']?.trim();
      if (!value || value.length > 100) throw new MappingError();
      return { value };
    }
    const end = values[role + '.lastRow'];
    const lastRow = end ? Number(end) : undefined;
    if (
      lastRow !== undefined &&
      (!Number.isSafeInteger(lastRow) || lastRow <= region.headerRow)
    )
      throw new MappingError();
    const product = column('product');
    const productKey = column('productKey');
    const sku = column('sku');
    const rowKey = column('rowKey');
    return {
      common: {
        sheet: region.sheet,
        headerRow: region.headerRow,
        ...(lastRow !== undefined && { lastRow }),
        quantity: column('quantity', true),
        unit: mapped('unit'),
        ...(productKey !== undefined && { productKey }),
        ...(sku !== undefined && { sku }),
        ...(rowKey !== undefined && { rowKey }),
      },
      product,
      mapped,
      column,
    };
  }

  const mapping: NativeWorkbookMapping = {};
  const opening = roleRegion('opening');
  if (opening) {
    const fields = roleFields('opening', opening);
    mapping.stock = {
      ...fields.common,
      product: fields.column('product', true),
      location: fields.mapped('location'),
    };
  }
  const sales = roleRegion('sales');
  if (sales) {
    const fields = roleFields('sales', sales);
    mapping.sales = {
      ...fields.common,
      ...(fields.product !== undefined && { product: fields.product }),
      date: fields.column('date', true),
      unitPrice: fields.column('unitPrice', true),
      ...(fields.column('lineTotal') !== undefined && {
        lineTotal: fields.column('lineTotal'),
      }),
      currency: fields.mapped('currency'),
      ...(fields.column('counterparty') !== undefined && {
        counterparty: fields.column('counterparty'),
      }),
      ...(fields.column('location') !== undefined && {
        location: fields.column('location'),
      }),
      transaction:
        values['sales.transaction'] === 'buyer_date'
          ? {
              mode: 'buyer-date',
              column: fields.column('buyerColumn', true),
              buyers: buyerSelections(values),
            }
          : values['sales.transaction'] === 'value'
            ? { mode: 'row' }
            : { column: fields.column('transaction', true) },
    };
  }
  return mapping;
}

function buyerSelections(values: Record<string, string>): string[] {
  try {
    const buyers: unknown = JSON.parse(values['sales.buyers'] ?? '[]');
    if (
      Array.isArray(buyers) &&
      buyers.every((name) => typeof name === 'string')
    )
      return buyers;
  } catch {
    /* The mapping is invalid. */
  }
  throw new MappingError();
}

function valuesFor(mapping: NativeWorkbookMapping) {
  const result: Record<string, string> = {};
  for (const [role, selection] of [
    ['opening', mapping.stock],
    ['sales', mapping.sales],
  ] as const) {
    if (!selection) continue;
    result[role + '.region'] = JSON.stringify([
      selection.sheet,
      selection.headerRow,
    ]);
    for (const [key, value] of Object.entries(selection)) {
      if (key === 'headerRow') continue;
      if (typeof value === 'number') result[role + '.' + key] = String(value);
      else if (typeof value === 'object' && value) {
        if (
          'mode' in value &&
          value.mode === 'buyer-date' &&
          'column' in value &&
          'buyers' in value
        ) {
          result['sales.transaction'] = 'buyer_date';
          result['sales.buyerColumn'] = String(value.column);
          result['sales.buyers'] = JSON.stringify(value.buyers);
        } else if ('column' in value)
          result[role + '.' + key] = String(value.column);
        else {
          result[role + '.' + key] = 'value';
          if ('value' in value)
            result[role + '.' + key + '.value'] = String(value.value);
        }
      }
    }
  }
  return result;
}

/** Columns matched for this upload: as reviewed in setup, else as read from the workbook. */
function advisedValues(state: OnboardingState | null, upload: Uploaded | null) {
  if (!upload) return {};
  const proposal =
    state?.proposal?.uploadId === upload.uploadId ? state.proposal : null;
  const selected =
    proposal &&
    new Set(
      proposal.recipes.filter((recipe) => recipe.selected).map(({ id }) => id),
    );
  if (selected && !selected.has('commerce.market-stock')) return {};
  const hints = proposal?.mappingHints ?? upload.mappingHints;
  const result: Record<string, string> = {};
  for (const role of ['stock', 'sales'] as const) {
    const candidates = hints.filter(
      (hint) =>
        hint.role === role && (!selected || selected.has(hint.recipeId)),
    );
    if (candidates.length !== 1) continue;
    const hint = candidates[0];
    const target = role === 'stock' ? 'opening' : role;
    const allowed = new Set(
      regionsFor(upload.inspection)
        .find(
          (region) =>
            region.sheet === hint.sheet && region.headerRow === hint.headerRow,
        )
        ?.columns.map(({ column }) => column) ?? [],
    );
    if (!allowed.size) continue;
    result[target + '.region'] = JSON.stringify([hint.sheet, hint.headerRow]);
    const supported =
      role === 'stock'
        ? [
            'product',
            'productKey',
            'sku',
            'rowKey',
            'quantity',
            'unit',
            'location',
          ]
        : [
            'product',
            'productKey',
            'sku',
            'rowKey',
            'quantity',
            'unit',
            'date',
            'unitPrice',
            'lineTotal',
            'currency',
            'counterparty',
            'location',
            'transaction',
          ];
    for (const [field, column] of Object.entries(hint.fields)) {
      if (supported.includes(field) && allowed.has(column))
        result[target + '.' + field] = String(column);
    }
  }
  return result;
}

/** Rows listed one by one on the page; more than this are only counted. */
const MAX_LISTED = 200;

const changesCount = ({
  quantity,
  onHand,
}: NativeWorkbookPreview['opening'][number]) =>
  onHand !== undefined && Number((quantity - onHand).toFixed(12)) !== 0;

function previewView(preview: NativeWorkbookPreview) {
  const links = preview.links ?? {};
  const added = new Map<string, string>();
  for (const { productKey, product } of [...preview.opening, ...preview.sales])
    if (!links[productKey] && !added.has(productKey))
      added.set(productKey, product);
  const recounts = preview.opening.filter(({ onHand }) => onHand !== undefined);
  const changed = recounts.filter(changesCount);
  const leftOut = preview.leftOut ?? [];
  const opening = new Map<
    string,
    { location: string; unit: string; quantity: number }
  >();
  for (const row of preview.opening) {
    const key = JSON.stringify([row.location, row.unit]);
    const tally = opening.get(key) ?? {
      location: row.location,
      unit: row.unit,
      quantity: 0,
    };
    tally.quantity += row.quantity;
    opening.set(key, tally);
  }
  const sales = new Map<
    string,
    { currency: string; transactions: Set<string>; amountMinor: number }
  >();
  const dates = new Set<string>();
  for (const row of preview.sales) {
    const tally = sales.get(row.currency) ?? {
      currency: row.currency,
      transactions: new Set<string>(),
      amountMinor: 0,
    };
    tally.amountMinor += row.amountMinor;
    tally.transactions.add(row.transactionKey);
    sales.set(row.currency, tally);
    dates.add(row.date);
  }
  const orderedDates = [...dates].sort();
  return {
    cookbookId: preview.cookbookId,
    summary: preview.summary,
    newProducts: added.size,
    newProductNames: [...added.values()].slice(0, 8),
    linkedProducts: Object.keys(links).length,
    recounts: changed
      .slice(0, MAX_LISTED)
      .map(({ row, product, location, unit, onHand, quantity }) => ({
        row,
        product,
        location,
        unit,
        before: onHand ?? 0,
        after: quantity,
      })),
    recountsChanged: changed.length,
    recountsSame: recounts.length - changed.length,
    leftOutRows: leftOut.reduce((sum, { count }) => sum + count, 0),
    leftOut: leftOut.slice(0, MAX_LISTED),
    zeroOpeningRows: preview.opening.filter(
      ({ quantity, onHand }) => quantity === 0 && onHand === undefined,
    ).length,
    opening: [...opening.values()],
    sales: [...sales.values()].map(({ transactions, ...sale }) => ({
      ...sale,
      saleCount: transactions.size,
    })),
    dates: [orderedDates[0], orderedDates.at(-1)] as const,
    groupBy: preview.mapping.sales?.transaction,
    stockSample: preview.opening
      .slice(0, 8)
      .map(({ row, product, quantity, unit, location }) => ({
        row,
        product,
        quantity,
        unit,
        location,
      })),
    salesSample: preview.sales
      .slice(0, 8)
      .map(({ row, product, quantity, unit, date, amountMinor, currency }) => ({
        row,
        product,
        quantity,
        unit,
        date,
        amountMinor,
        currency,
      })),
  };
}

function receiptView(saved: Awaited<ReturnType<Service['load']>>) {
  if (!saved?.receipt) return null;
  const { receipt, preview } = saved;
  const totals = new Map<string, number>();
  const salesRows = receipt.sales.reduce((sum, sale) => {
    totals.set(
      sale.currency,
      (totals.get(sale.currency) ?? 0) + sale.amountMinor,
    );
    return sum + sale.rowCount;
  }, 0);
  const openings = new Set(
    receipt.openings.map(({ sourceRowId }) => sourceRowId),
  );
  const expectedOpenings = preview.opening.filter(
    ({ quantity, onHand }) => quantity !== 0 && onHand === undefined,
  );
  const corrections = new Set(
    receipt.corrections?.map(({ sourceRowId }) => sourceRowId),
  );
  const expectedCorrections = preview.opening.filter(changesCount);
  const expectedTotals = Object.entries(preview.summary.salesTotalsMinor);
  const verified =
    receipt.products.length === preview.summary.products &&
    receipt.openings.length === expectedOpenings.length &&
    expectedOpenings.every(({ sourceRowId }) => openings.has(sourceRowId)) &&
    corrections.size === expectedCorrections.length &&
    expectedCorrections.every(({ sourceRowId }) =>
      corrections.has(sourceRowId),
    ) &&
    receipt.sales.length === preview.summary.saleTransactions &&
    salesRows === preview.summary.saleLines &&
    expectedTotals.length === totals.size &&
    expectedTotals.every(
      ([currency, amount]) => totals.get(currency) === amount,
    );
  return {
    verified,
    products: receipt.products.length,
    openings: receipt.openings.length,
    corrections: corrections.size,
    sales: receipt.sales.length,
    salesRows,
    salesTotals: [...totals].map(([currency, amountMinor]) => ({
      currency,
      amountMinor,
    })),
  };
}

export const load: PageServerLoad = async (event) => {
  if (!event.locals.user) redirect(303, '/setup');
  const workbook = service();
  const uploadId = event.url.searchParams.get('upload');
  const proposalId = event.url.searchParams.get('proposal');
  const listing = !uploadId && !proposalId;
  const refreshing = event.url.searchParams.get('refresh') === '1';
  const navigation = await event.parent();
  const setupComplete = onboardingFinished(navigation.onboarding);
  const canOpenRecords = navigation.onboarding?.completed === true;
  try {
    const [upload, saved, previous] = await Promise.all([
      uploadId
        ? workbook.loadUpload({ event, uploadId: requiredId(uploadId) })
        : null,
      proposalId
        ? workbook.load({ event, proposalId: requiredId(proposalId) })
        : null,
      listing
        ? workbook.list({
            event,
            before: event.url.searchParams.get('before') ?? undefined,
          })
        : { entries: [], next: null },
    ]);
    if (proposalId && !saved) error(404);
    // It went on after its page was reloaded, so nobody was told how it ended.
    const run = proposalId ? workbook.importRun(event, proposalId) : null;
    const failed = run?.state === 'failed' ? run.failure : undefined;
    return {
      importFailure: failed
        ? {
            message: failed.message || null,
            recoveryHref: failed.recovery
              ? query({ proposal: failed.recovery })
              : null,
          }
        : null,
      maxWorkbookBytes: NATIVE_WORKBOOK_MAX_BYTES,
      upload: upload
        ? {
            uploadId: upload.uploadId,
            filename: upload.filename,
            priorHref:
              upload.priorAppliedProposalId &&
              upload.priorAppliedProposalId !== proposalId
                ? query({ proposal: upload.priorAppliedProposalId })
                : null,
            regions: regionsFor(upload.inspection),
          }
        : null,
      expired: !!uploadId && !upload,
      saved: saved
        ? {
            proposalId: saved.proposalId,
            filename: saved.filename,
            digest: saved.digest,
            canApply: saved.canApply,
            canReconfirm: saved.canReconfirm,
            refreshReason: saved.refreshReason,
            applied: !!saved.receipt,
            receipt: receiptView(saved),
            review: previewView(saved.preview),
            openingOn: saved.openingOn,
          }
        : null,
      designed:
        !!navigation.onboarding?.proposal?.sourceDigest &&
        navigation.onboarding.proposal.sourceDigest ===
          (upload?.inspection.sourceDigest ?? saved?.preview.sourceDigest),
      listing,
      olderHref: previous.next
        ? '/workbook?' +
          new URLSearchParams({ before: previous.next }) +
          '#saved-imports'
        : null,
      previous: previous.entries.map((entry) => ({
        href: query({ proposal: entry.proposalId }),
        label: entry.filename,
        applied: !!entry.receipt,
      })),
      values: upload?.draft
        ? {
            ...valuesFor(upload.draft.mapping),
            ...(upload.draft.openingOn && {
              openingOn: upload.draft.openingOn,
            }),
          }
        : saved
          ? {
              ...valuesFor(saved.preview.mapping),
              ...(saved.openingOn && { openingOn: saved.openingOn }),
            }
          : advisedValues(navigation.onboarding, upload),
      refreshing,
      setupComplete,
      canOpenRecords,
      detailHref: proposalId ? query({ proposal: proposalId }) : null,
      refreshHref: proposalId
        ? query({ proposal: proposalId, refresh: true })
        : null,
      backHref: canOpenRecords ? '/operations' : '/onboarding',
      onboardingHref: onboardingLink(
        upload?.uploadId,
        saved?.proposalId,
        setupComplete,
      ),
      initialSetup: !canOpenRecords,
    };
  } catch (cause) {
    if (cause instanceof OperationError) error(cause.status, cause.message);
    throw cause;
  }
};

export const actions: Actions = {
  inspect: async (event) => {
    const workbook = service();
    const data = await event.request.formData();
    const file = data.get('workbook');
    if (
      !(file instanceof File) ||
      !file.size ||
      !file.name.toLowerCase().endsWith('.xlsx')
    )
      return fail(400, { invalidFile: true });
    if (file.size > NATIVE_WORKBOOK_MAX_BYTES)
      return fail(413, { tooLarge: true });
    const proposalId = event.url.searchParams.get('proposal');
    let upload: Awaited<ReturnType<typeof workbook.inspect>>;
    try {
      upload = await workbook.inspect({
        event,
        filename: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
    } catch (cause) {
      return failure(cause);
    }
    const stateResponse = await event.fetch('/api/onboarding');
    if (stateResponse.ok) {
      const state: OnboardingState = await stateResponse.json();
      if (!state.completed || state.rerunning) {
        await event.fetch('/api/onboarding', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: event.url.origin,
          },
          body: JSON.stringify({
            action: 'propose',
            revision: state.revision,
            uploadId: upload.uploadId,
          }),
        });
        // Even if proposal generation fails (for example a stale revision), the
        // retained, owner-scoped upload can be reviewed again from setup.
        redirect(
          303,
          onboardingLink(upload.uploadId, proposalId ?? undefined, false),
        );
      }
    }
    redirect(
      303,
      query({
        upload: upload.uploadId,
        proposal: proposalId ?? undefined,
        refresh: !!proposalId,
      }),
    );
  },
  preview: async (event) => review(event, false),
  features: async (event) => {
    const workbook = service();
    const uploadId = requiredId(event.url.searchParams.get('upload'));
    const existing = event.url.searchParams.get('proposal') ?? undefined;
    try {
      await workbook.addFeatures({ event, uploadId });
    } catch (cause) {
      return failure(cause, formValues(await event.request.formData()));
    }
    // A fresh request, so the rows are checked with the added features.
    redirect(
      303,
      query({ upload: uploadId, proposal: existing, refresh: !!existing }),
    );
  },
  save: async (event) => review(event, true),
  buyers: async (event) => {
    const workbook = service();
    const uploadId = requiredId(event.url.searchParams.get('upload'));
    const values = formValues(await event.request.formData());
    try {
      const upload = await workbook.loadUpload({ event, uploadId });
      if (!upload) return fail(404, { expired: true });
      const region = regionsFor(upload.inspection).find(
        ({ key }) => key === values['sales.region'],
      );
      const column = Number(values['sales.buyerColumn']);
      const lastRow = values['sales.lastRow']
        ? Number(values['sales.lastRow'])
        : undefined;
      if (!region?.columns.some((item) => item.column === column))
        return fail(400, { reviewFailed: true, values });
      const buyerChoices = await workbook.buyers({
        event,
        uploadId,
        sheet: region.sheet,
        headerRow: region.headerRow,
        lastRow,
        column,
      });
      return { values, buyerChoices };
    } catch (cause) {
      return failure(cause, values);
    }
  },
  apply: async (event) => {
    const workbook = service();
    const proposalId = requiredId(event.url.searchParams.get('proposal'));
    const fields = await event.request.formData();
    const value = fields.get('digest');
    if (typeof value !== 'string' || !value)
      return fail(400, { applyFailed: true });
    // Pressed again while it runs: join, without waiting on the database.
    const running = workbook.importRun(event, proposalId);
    if (running?.state === 'running') return { running };
    const waiting = String(fields.get('waiting') ?? '').slice(0, 300);
    let target = { proposalId, digest: value };
    try {
      const saved = await workbook.load({ event, proposalId });
      if (!saved) error(404);
      if (saved.digest !== value) return fail(409, { reviewFailed: true });
      if (saved.receipt) redirect(303, query({ proposal: saved.proposalId }));
      const onboarding = await event.fetch('/api/onboarding');
      if (!onboarding.ok) return fail(onboarding.status, { applyFailed: true });
      if (!onboardingFinished(await onboarding.json()))
        return fail(409, { mustFinishSetup: true });
      const approved = saved.canReconfirm
        ? await workbook.reconfirm({ event, ...target })
        : saved;
      target = { proposalId: approved.proposalId, digest: approved.digest };
      if (!approved.receipt) {
        const run = await workbook.startApply({ event, ...target, waiting });
        if (run.state === 'running') return { running: run };
        target.proposalId = run.proposalId;
      }
    } catch (cause) {
      return failure(cause);
    }
    redirect(303, query({ proposal: target.proposalId }));
  },
};

function formValues(fields: FormData) {
  const values: Record<string, string> = {};
  for (const [key, value] of fields) {
    if (key === 'sales.buyer' || key === 'sales.buyerList') continue;
    if (typeof value === 'string' && /^(?:opening|sales)\./.test(key))
      values[key] = value;
  }
  const buyers = fields
    .getAll('sales.buyer')
    .filter((name): name is string => typeof name === 'string');
  if (fields.has('sales.buyerList'))
    values['sales.buyers'] = JSON.stringify(buyers);
  const openingOn = fields.get('openingOn');
  if (typeof openingOn === 'string') values.openingOn = openingOn;
  const answers = readAnswers(fields);
  if (Object.keys(answers).length) values.answers = JSON.stringify(answers);
  return values;
}

function keptAnswers(fields: FormData): WorkbookDecisions {
  const kept = fields.get('answers');
  if (typeof kept === 'string' && kept) {
    try {
      const value: unknown = JSON.parse(kept);
      if (value && typeof value === 'object' && !Array.isArray(value))
        return value;
    } catch {
      /* Ask again. */
    }
  }
  return {};
}

/** Answers to the questions of the last check, with any given just now. */
function readAnswers(fields: FormData): WorkbookDecisions {
  const earlier = keptAnswers(fields);
  const products: Record<string, string> = { ...earlier.products };
  const locations: Record<string, string> = { ...earlier.locations };
  for (const [key, value] of fields) {
    if (typeof value !== 'string' || !value) continue;
    if (key.startsWith('answer.product.'))
      products[key.slice('answer.product.'.length)] = value;
    if (key.startsWith('answer.location.')) {
      const name = key.slice('answer.location.'.length);
      // The new answer is for the place, however an earlier answer wrote its name.
      for (const other of Object.keys(locations))
        if (workbookNameKey(other) === workbookNameKey(name))
          delete locations[other];
      locations[name] = value;
    }
  }
  const choice = fields.get('answer.repeats');
  const repeats =
    choice === 'add'
      ? ('all' as const)
      : choice === 'leave'
        ? []
        : choice === 'choose'
          ? fields.getAll('answer.repeat').map(Number)
          : earlier.repeats;
  const about = fields.get('answer.repeatsFor');
  const repeatsFor =
    choice && typeof about === 'string' && about ? about : earlier.repeatsFor;
  return {
    ...(Object.keys(products).length && { products }),
    ...(Object.keys(locations).length && { locations }),
    ...(repeats !== undefined && {
      repeats,
      ...(repeatsFor && { repeatsFor }),
    }),
  };
}

/** One answer for all products is for the questions the person saw, not for any that other answers uncover. */
async function eachAnswer(
  decisions: WorkbookDecisions,
  seen: () => Promise<Reviewed>,
): Promise<WorkbookDecisions> {
  const { '*': all, ...products } = decisions.products ?? {};
  if (!all) return decisions;
  for (const { id, answer } of (await seen()).questions?.products ?? [])
    if (!answer) products[id] ??= all;
  return { ...decisions, products };
}

type Reviewed = Awaited<ReturnType<Service['preview']>>;

function questionsView({ questions, preview }: Reviewed) {
  if (!questions) return null;
  const { products, locations, repeats, problems } = questions;
  if (
    !products.length &&
    !locations.length &&
    !repeats.length &&
    !problems.length
  )
    return null;
  const chosen = preview.decisions?.repeats;
  return {
    products: products.slice(0, MAX_LISTED),
    productCount: products.length,
    locations,
    repeats: repeats.slice(0, MAX_LISTED),
    repeatCount: repeats.length,
    repeatsFor: questions.repeatsFor ?? '',
    repeatChoice:
      chosen === undefined
        ? null
        : chosen === 'all'
          ? ('add' as const)
          : chosen.length
            ? ('choose' as const)
            : ('leave' as const),
    repeatRows: Array.isArray(chosen) ? chosen : [],
    problems: problems.slice(0, 20),
  };
}

async function review(event: ActionEvent, save: boolean) {
  const workbook = service();
  const uploadId = requiredId(event.url.searchParams.get('upload'));
  const existingProposalId =
    event.url.searchParams.get('proposal') ?? undefined;
  const fields = await event.request.formData();
  const values = formValues(fields);
  let proposalId: string;
  try {
    const upload = await workbook.loadUpload({ event, uploadId });
    if (!upload) return fail(404, { expired: true });
    const mapping = readMapping(upload, values);
    if (!mapping.stock && !mapping.sales)
      return fail(400, { missingRole: true, values });
    const request = {
      event,
      uploadId,
      mapping,
      existingProposalId,
      openingOn: values.openingOn || undefined,
    };
    let decisions: WorkbookDecisions | undefined = values.answers
      ? JSON.parse(values.answers)
      : undefined;
    if (decisions) {
      decisions = await eachAnswer(decisions, () =>
        workbook.preview({ ...request, decisions: keptAnswers(fields) }),
      );
      values.answers = JSON.stringify(decisions);
    }
    if (!save) {
      const reviewed = await workbook.preview({ ...request, decisions });
      return {
        values,
        review: previewView(reviewed.preview),
        digest: reviewed.digest,
        canSave: reviewed.canSave,
        questions: questionsView(reviewed),
        ready: reviewed.ready,
        allowed: reviewed.allowed,
        missing: reviewed.missing,
        replayedHref: reviewed.replayed
          ? query({ proposal: reviewed.replayed })
          : null,
      };
    }
    const digest = fields.get('digest');
    if (typeof digest !== 'string' || !digest)
      return fail(400, { reviewFailed: true, values });
    proposalId = (await workbook.save({ ...request, digest, decisions }))
      .proposalId;
  } catch (cause) {
    if (cause instanceof MappingError)
      return fail(400, { reviewFailed: true, values });
    return failure(cause, values);
  }
  redirect(303, query({ proposal: proposalId }));
}
