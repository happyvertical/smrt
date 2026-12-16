import {
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPinnedSdkCatalog } from '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog.ts';
import {
  checkPin,
  fetchPinnedSdkCatalog,
} from './sdk-catalog-pin-advisory.mjs';

export const catalogDirectory = new URL(
  '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog-data/',
  import.meta.url,
);

export async function refreshSdkCatalog({
  directory = catalogDirectory,
  npmrc,
  fetcher = fetch,
  version,
}) {
  const pinPath = new URL('pin.json', directory);
  const leafPath = new URL('capability-catalog.json', directory);
  const previousPin = readFileSync(pinPath);
  const request = JSON.parse(previousPin);
  if (
    request?.schemaVersion !== 1 ||
    request.packageName !== '@happyvertical/sdk-mcp'
  ) {
    throw new Error('The catalog pin has an unsupported schema or producer.');
  }
  const { bytes, pin } = await fetchPinnedSdkCatalog({
    version: version ?? request.requestedVersion,
    npmrc,
    fetcher,
  });

  // Stage both verified outputs before changing either tracked file. Renaming
  // the lock last makes an interrupted replacement fail closed in the loader.
  const stage = mkdtempSync(fileURLToPath(new URL('.refresh-', directory)));
  try {
    const stagedLeaf = join(stage, 'capability-catalog.json');
    const stagedPin = join(stage, 'pin.json');
    writeFileSync(stagedLeaf, bytes);
    writeFileSync(stagedPin, `${JSON.stringify(pin, null, 2)}\n`);
    if (!readFileSync(pinPath).equals(previousPin)) {
      throw new Error(
        'The catalog pin changed during refresh. Run the refresh again.',
      );
    }
    renameSync(stagedLeaf, leafPath);
    renameSync(stagedPin, pinPath);
    return pin;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function refreshLatestSdkCatalog({
  directory = catalogDirectory,
  npmrc,
  fetcher = fetch,
}) {
  const comparison = await checkPin({
    pin: loadPinnedSdkCatalog(directory),
    npmrc,
    fetcher,
  });
  if (comparison.status === 'current') return undefined;
  if (!['pending', 'investigate'].includes(comparison.status)) {
    throw new Error(
      `Release comparison failed (${comparison.status}). ${comparison.detail}`,
    );
  }
  return refreshSdkCatalog({
    directory,
    npmrc,
    fetcher,
    version: comparison.candidate,
  });
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const latest = args.length === 1 && args[0] === '--latest';
    if (args.length && !latest) {
      throw new Error('Usage: node scripts/refresh-sdk-catalog.mjs [--latest]');
    }
    const npmrc = readFileSync(new URL('../.npmrc', import.meta.url), 'utf8');
    const pin = latest
      ? await refreshLatestSdkCatalog({ npmrc })
      : await refreshSdkCatalog({ npmrc });
    process.stdout.write(
      pin
        ? `Refreshed the SDK capability catalog to ${pin.releaseVersion}.\n`
        : 'The SDK capability catalog is current.\n',
    );
  } catch (error) {
    process.stderr.write(`SDK catalog refresh failed. ${error.message}\n`);
    process.exitCode = 1;
  }
}
