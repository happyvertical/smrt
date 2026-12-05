import { withLanguageDocument } from '#lib/server/i18n.js';
import { host } from '#lib/server/smrt.js';

export const { init } = host;
export const handle = withLanguageDocument(host.handle);
