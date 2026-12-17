import { error } from '@sveltejs/kit';
import { hostFor } from '#lib/server/host.js';
import {
  assertNativeRecordId,
  callerOf,
  ident,
  loadError,
  nativeText,
} from '#lib/server/http.js';
import { readInvoiceDraftOptions } from '#lib/server/invoice-preparation.js';
import { readTransactionDocument } from '#lib/server/transactions.js';
import { DEPENDS } from '#lib/ui/events.js';
import { modelHref } from '#lib/ui/menu.js';
import { recordReturnHref } from '#lib/ui/record-return.js';
import { transactionPaper } from '#lib/ui/transaction-print.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
  event.setHeaders({ 'cache-control': 'private, no-store' });
  const who = await callerOf(event).catch((cause) => loadError(cause, event));
  const { params, depends, parent, url } = event;
  await assertNativeRecordId(params.id, event);
  const unavailable = async () =>
    error(
      404,
      await nativeText(event, 'app_shell.transaction_print.unavailable'),
    );
  try {
    ident(params.model, 'model');
  } catch {
    return unavailable();
  }
  const draft = url.searchParams.get('draft');
  if (draft !== null && (draft !== 'invoice' || who.kind !== 'owner'))
    return unavailable();

  depends(DEPENDS.records);
  const host = await hostFor('live');
  const document = await readTransactionDocument(
    host,
    who,
    params.model,
    params.id,
  );
  if (!document) return unavailable();
  if (
    draft === 'invoice' &&
    (document.kind !== 'sale' ||
      !document.printable ||
      document.postingState === 'draft')
  )
    return unavailable();

  const { i18n } = await parent();
  const language = url.searchParams.get('lang');
  const search = new URLSearchParams(language ? { lang: language } : {});
  const list = modelHref(params.model);
  const returnTo = recordReturnHref(
    params.model,
    url.searchParams.get('returnTo'),
  );
  if (returnTo !== list) search.set('returnTo', returnTo);
  const recordPath = `${list}/${encodeURIComponent(params.id)}`;
  const backHref = recordPath + (search.size ? `?${search}` : '');
  if (draft) search.set('draft', draft);
  search.set('paper', 'a4');
  const a4 = `${recordPath}/print?${search}`;
  search.set('paper', 'letter');
  const draftInvoice =
    draft === 'invoice' && who.kind === 'owner'
      ? {
          sale: document,
          ...(await readInvoiceDraftOptions(host, who.principal, document)),
        }
      : null;
  return {
    draftInvoice,
    document: document.printable ? document : null,
    issues: document.issues,
    kind: document.kind,
    backHref,
    paperHrefs: { a4, letter: `${recordPath}/print?${search}` },
    paper: transactionPaper(url.searchParams.get('paper'), i18n.locale),
  };
};
