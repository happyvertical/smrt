/**
 * Importer bookkeeping column names. Kept free of imports so browser-bound UI
 * code can share them without pulling the server-only engine into the client
 * bundle.
 */
export const WORKBOOK_ROW = 'workbookRow';
export const WORKBOOK_LOOKUP = 'workbookLookup';
export const WORKBOOK_SOURCE_DIGEST = 'workbookSourceDigest';
export const WORKBOOK_SOURCE_SHEET = 'workbookSourceSheet';
export const WORKBOOK_RECEIPT = 'workbookReceipt';

/** Review-only aliases outside the workbook plan's table-key grammar. */
export const WORKBOOK_SALES_PREVIEW = '@sales';
export const WORKBOOK_SALE_ITEMS_PREVIEW = '@sale-items';
