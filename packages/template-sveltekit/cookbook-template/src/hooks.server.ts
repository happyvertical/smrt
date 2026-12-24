import { withLanguageDocument } from '#lib/server/i18n.js';
import { host } from '#lib/server/smrt.js';

export const { init } = host;
const answer = withLanguageDocument(host.handle);
// A workbook import holds the database until it ends, so its progress is
// answered before anything that would read it.
export const handle: typeof answer = (input) =>
  host.workbookImport?.whileImporting(input.event) ?? answer(input);
