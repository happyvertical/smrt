/** Lossless trusted-data encoding for the size-bounded Planner iframe. Build-time only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

// Printable ASCII without quotes, backslash, backtick, dollar, ampersand or HTML delimiters.
export const base85Alphabet = Array.from({ length: 94 }, (_, index) => String.fromCharCode(index + 33))
  .filter(char => !['"', "'", '\\', '`', '$', '&', '<', '>'].includes(char)).slice(0, 85).join('');
/** @typedef {{key:string,locale:string,template:string,packageName?:string}} CatalogMessage */
/** @typedef {{packageName:string,messages:readonly CatalogMessage[]}} Catalog */
/** @typedef {[string, (string|number)[][]]} CatalogGroup */
/** @typedef {[string, CatalogGroup[]]} PooledOwner */
/** @type {(a:string,b:string)=>number} */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
/** @param {Uint8Array} bytes */
export function encodeBase85(bytes) {
  let output = '';
  for (let offset = 0; offset < bytes.length; offset += 4) {
    let value = 0;
    for (let index = 0; index < 4; index++) value = value * 256 + (bytes[offset + index] ?? 0);
    const chars = new Array(5);
    for (let index = 4; index >= 0; index--) { chars[index] = base85Alphabet[value % 85]; value = Math.floor(value / 85); }
    output += chars.join('');
  }
  return output;
}
/** @param {readonly Catalog[]} catalogs @returns {Catalog[]} */
export function canonicalCatalogs(catalogs) {
  const seen = new Set();
  return catalogs.map(catalog => {
    assert.ok(catalog && typeof catalog.packageName === 'string' && catalog.packageName && !seen.has(catalog.packageName), 'Invalid or duplicate catalog owner');
    seen.add(catalog.packageName);
    assert.ok(Array.isArray(catalog.messages), 'Invalid catalog messages');
    const messages = catalog.messages.map(message => {
      assert.ok(message && typeof message.key === 'string' && typeof message.template === 'string' && ['en', 'es'].includes(message.locale), 'Invalid canonical message');
      assert.ok(Object.keys(message).every(key => ['key', 'locale', 'template', 'packageName'].includes(key)), 'Unsupported canonical message metadata');
      assert.ok(message.packageName === undefined || message.packageName === catalog.packageName, 'A leaf contains foreign message ownership');
      return { key: message.key, locale: message.locale, template: message.template, ...(message.packageName === undefined ? {} : { packageName: message.packageName }) };
    }).sort((a, b) => compare(JSON.stringify([a.key, a.locale, a.template, a.packageName]), JSON.stringify([b.key, b.locale, b.template, b.packageName])));
    return { packageName: catalog.packageName, messages };
  }).sort((a, b) => compare(a.packageName, b.packageName));
}
/** @param {readonly Catalog[]} catalogs */
export function poolCatalogs(catalogs) {
  const canonical = canonicalCatalogs(catalogs);
  /** @type {string[]} */ const templates = [];
  /** @type {Map<string,number>} */ const templateIds = new Map();
  /** @param {string} value @returns {number} */
  const template = value => { const known=templateIds.get(value); if(known!==undefined)return known; const index=templates.length; templates.push(value); templateIds.set(value,index); return index; };
  /** @type {(string|number)[][]} */ const allRows = [];
  /** @type {PooledOwner[]} */ const owners = canonical.map(catalog => {
    /** @type {Map<string,{en:CatalogMessage[],es:CatalogMessage[]}>} */ const pairs = new Map();
    /** @type {Map<string,(string|number)[][]>} */ const groups = new Map();
    for (const message of catalog.messages) { const pair = pairs.get(message.key) ?? { en: [], es: [] }; (message.locale==='en'?pair.en:pair.es).push(message); pairs.set(message.key, pair); }
    for (const [key, pair] of [...pairs].sort(([a], [b]) => compare(a, b))) {
      assert.ok(pair.en.length && pair.es.length, `${catalog.packageName}/${key}: missing canonical locale`);
      const english=pair.en[0],spanish=pair.es[0]; assert.ok(english&&spanish);
      /** @type {readonly ['en','es']} */ const locales=['en','es'];
      for (const locale of locales) assert.ok(pair[locale].every(message => message.template === (locale==='en'?english:spanish).template && message.packageName === (locale==='en'?english:spanish).packageName), 'Conflicting duplicate message metadata');
      const parts = key.split('.'), depth = Math.min(['fields', 'models'].includes(parts[1]) ? 3 : 2, parts.length - 1);
      const prefix = parts.slice(0, depth).join('.'), suffix = parts.slice(depth).join('.');
      const flags = (english.packageName === undefined ? 0 : 1) | (spanish.packageName === undefined ? 0 : 2);
      const row = [suffix, template(english.template), template(spanish.template)];
      if (flags || pair.en.length !== 1 || pair.es.length !== 1) row.push(flags);
      if (pair.en.length !== 1 || pair.es.length !== 1) row.push(pair.en.length, pair.es.length);
      const rows = groups.get(prefix) ?? []; rows.push(row); groups.set(prefix, rows);
      allRows.push(row);
    }
    return [catalog.packageName, [...groups]];
  });
  // Keep language text contiguous for gzip while sharing templates globally.
  /** @type {string[]} */ const localeFirstTemplates = [];
  /** @type {Map<number,number>} */ const localeFirstIds = new Map();
  for (const column of [1, 2]) for (const row of allRows) {
    const previous = /** @type {number} */ (row[column]);
    const known = localeFirstIds.get(previous);
    if (known !== undefined) row[column] = known;
    else {
      row[column] = localeFirstTemplates.length;
      localeFirstIds.set(previous, localeFirstTemplates.length);
      localeFirstTemplates.push(templates[previous]);
    }
  }
  return { v: 1, t: localeFirstTemplates, c: owners };
}
/** @param {readonly Catalog[]} catalogs */
export function compressCatalogs(catalogs) {
  const canonical = canonicalCatalogs(catalogs);
  const pool = poolCatalogs(canonical);
  // Keep each owner's row order and template pool. Neighboring IDs usually
  // differ by little, so owner-local deltas compress well with native gzip.
  for (const [, groups] of pool.c) {
    let previousEnglish = 0;
    let previousSpanish = 0;
    for (const [, rows] of groups) {
      for (const row of rows) {
        const english = /** @type {number} */ (row[1]);
        const spanish = /** @type {number} */ (row[2]);
        row[1] = english - previousEnglish;
        row[2] = spanish - previousSpanish;
        previousEnglish = english;
        previousSpanish = spanish;
      }
    }
  }
  const pooled = Buffer.from(JSON.stringify({ ...pool, v: 2 }));
  const compressed = gzipSync(pooled, { level: 9 });
  // Canonicalize gzip's OS tag so the same payload has one portable encoding.
  compressed[9] = 255;
  return {
    format: 1, data: encodeBase85(compressed), compressedBytes: compressed.length, decodedBytes: pooled.length,
    sha256: createHash('sha256').update(pooled).digest('hex'),
    canonicalSha256: createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),
    catalogCount: canonical.length, messageCount: canonical.reduce((count, catalog) => count + catalog.messages.length, 0),
  };
}
