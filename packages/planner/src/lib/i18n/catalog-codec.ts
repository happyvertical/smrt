/** Internal trusted-data codec; public callers use loadPlannerCatalogs. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';

const alphabet = Array.from({ length: 94 }, (_, index) =>
  String.fromCharCode(index + 33),
)
  .filter((char) => !['"', "'", '\\', '`', '$', '&', '<', '>'].includes(char))
  .slice(0, 85)
  .join('');
const invalid = () => new Error('PLANNER_CATALOG_DATA_INVALID');
export function decodeCatalogBase85(
  data: string,
  expectedBytes: number,
): Uint8Array<ArrayBuffer> {
  if (
    !Number.isSafeInteger(expectedBytes) ||
    expectedBytes < 0 ||
    data.length !== Math.ceil(expectedBytes / 4) * 5
  )
    throw invalid();
  const bytes = new Uint8Array(Math.ceil(expectedBytes / 4) * 4);
  for (let offset = 0; offset < data.length; offset += 5) {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const digit = alphabet.indexOf(data.charAt(offset + index));
      if (digit < 0) throw invalid();
      value = value * 85 + digit;
    }
    if (value > 0xffffffff) throw invalid();
    for (let index = 3; index >= 0; index--) {
      bytes[(offset / 5) * 4 + index] = value % 256;
      value = Math.floor(value / 256);
    }
  }
  for (const byte of bytes.subarray(expectedBytes))
    if (byte !== 0) throw invalid();
  return bytes.slice(0, expectedBytes);
}
const integer = (value: unknown, maximum: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= maximum;
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
/** Reconstructs every original owner, locale, optional message owner and duplicate record. */
export function expandPlannerCatalogs(
  value: unknown,
  expectedOwners: number,
  expectedMessages: number,
): readonly ApplicationMessageCatalog[] {
  if (!value || typeof value !== 'object') throw invalid();
  const version = Reflect.get(value, 'v');
  if (version !== 1 && version !== 2) throw invalid();
  const templates: unknown = Reflect.get(value, 't'),
    owners: unknown = Reflect.get(value, 'c');
  if (
    !strings(templates) ||
    !Array.isArray(owners) ||
    owners.length !== expectedOwners
  )
    throw invalid();
  const result: ApplicationMessageCatalog[] = [],
    names = new Set<string>();
  let count = 0;
  for (const catalog of owners) {
    if (
      !Array.isArray(catalog) ||
      catalog.length !== 2 ||
      typeof catalog[0] !== 'string' ||
      !catalog[0] ||
      names.has(catalog[0]) ||
      !Array.isArray(catalog[1])
    )
      throw invalid();
    const packageName = catalog[0],
      messages: ApplicationMessageCatalog['messages'][number][] = [];
    names.add(packageName);
    let previousEnglish = 0;
    let previousSpanish = 0;
    for (const group of catalog[1]) {
      if (
        !Array.isArray(group) ||
        group.length !== 2 ||
        typeof group[0] !== 'string' ||
        !Array.isArray(group[1])
      )
        throw invalid();
      for (const row of group[1]) {
        if (!Array.isArray(row) || ![3, 4, 6].includes(row.length))
          throw invalid();
        const [
          suffix,
          englishId,
          spanishId,
          flags = 0,
          enCount = 1,
          esCount = 1,
        ] = row;
        if (
          version === 2 &&
          (!Number.isSafeInteger(englishId) || !Number.isSafeInteger(spanishId))
        )
          throw invalid();
        const en = version === 2 ? previousEnglish + englishId : englishId;
        const es = version === 2 ? previousSpanish + spanishId : spanishId;
        if (
          typeof suffix !== 'string' ||
          !integer(en, templates.length - 1) ||
          !integer(es, templates.length - 1) ||
          !integer(flags, 3) ||
          !integer(enCount, expectedMessages) ||
          !integer(esCount, expectedMessages) ||
          !enCount ||
          !esCount
        )
          throw invalid();
        previousEnglish = en;
        previousSpanish = es;
        const english = templates[en],
          spanish = templates[es];
        if (typeof english !== 'string' || typeof spanish !== 'string')
          throw invalid();
        const key = group[0] ? `${group[0]}.${suffix}` : suffix;
        for (const [locale, template, repetitions, owned] of [
          ['en', english, enCount, flags & 1],
          ['es', spanish, esCount, flags & 2],
        ] as const) {
          if (count + repetitions > expectedMessages) throw invalid();
          for (let index = 0; index < repetitions; index++)
            messages.push({
              key,
              locale,
              template,
              ...(owned ? { packageName } : {}),
            });
          count += repetitions;
        }
      }
    }
    result.push({ packageName, messages });
  }
  if (count !== expectedMessages) throw invalid();
  return result;
}

export interface CompressedPlannerCatalogData {
  format: number;
  data: string;
  compressedBytes: number;
  decodedBytes: number;
  sha256: string;
  catalogCount: number;
  messageCount: number;
}
const aborted = () =>
  new DOMException('Planner catalog loading cancelled', 'AbortError');
/** Native browser gzip; no requests, executable data, backend imports or shared locale state. */
export async function loadCompressedPlannerData(
  compressedCatalogData: CompressedPlannerCatalogData,
  options: { signal?: AbortSignal } = {},
): Promise<readonly ApplicationMessageCatalog[]> {
  const { signal } = options;
  if (signal?.aborted) throw aborted();
  if (typeof DecompressionStream !== 'function' || !globalThis.crypto?.subtle)
    throw new Error('PLANNER_CATALOG_NATIVE_DECODER_UNAVAILABLE');
  if (compressedCatalogData.format !== 1) throw invalid();
  const compressed = decodeCatalogBase85(
    compressedCatalogData.data,
    compressedCatalogData.compressedBytes,
  );
  const reader = new Blob([compressed.buffer])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  let cancelled = false;
  let rejectAbort: (() => void) | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  const cancellation = new Promise<never>((_, reject) => {
    rejectAbort = () => {
      cancelled = true;
      void reader.cancel().catch(() => {});
      reject(aborted());
    };
    signal?.addEventListener('abort', rejectAbort, { once: true });
  });
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      cancelled = true;
      void reader.cancel().catch(() => {});
      reject(new Error('PLANNER_CATALOG_DECODE_TIMEOUT'));
    }, 5000);
  });
  try {
    const read = async () => {
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > compressedCatalogData.decodedBytes) throw invalid();
        chunks.push(next.value);
      }
      if (length !== compressedCatalogData.decodedBytes) throw invalid();
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      return bytes;
    };
    const decode = async () => {
      const bytes = await read();
      if (cancelled || signal?.aborted) throw aborted();
      const digest = new Uint8Array(
        await globalThis.crypto.subtle.digest('SHA-256', bytes.buffer),
      );
      if (
        Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(
          '',
        ) !== compressedCatalogData.sha256
      )
        throw invalid();
      if (cancelled || signal?.aborted) throw aborted();
      return expandPlannerCatalogs(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        compressedCatalogData.catalogCount,
        compressedCatalogData.messageCount,
      );
    };
    return await Promise.race([decode(), cancellation, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (rejectAbort) signal?.removeEventListener('abort', rejectAbort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
