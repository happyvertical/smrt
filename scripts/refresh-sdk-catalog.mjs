import {
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchPinnedSdkCatalog } from './sdk-catalog-pin-advisory.mjs';

const catalogDirectory = new URL(
  '../packages/smrt-dev-mcp/src/knowledge/sdk-catalog-data/',
  import.meta.url,
);

export async function refreshSdkCatalog({
  directory = catalogDirectory,
  npmrc,
  fetcher = fetch,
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
    version: request.requestedVersion,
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

if (import.meta.main) {
  try {
    const npmrc = readFileSync(new URL('../.npmrc', import.meta.url), 'utf8');
    const pin = await refreshSdkCatalog({ npmrc });
    process.stdout.write(
      `Refreshed the SDK capability catalog to ${pin.releaseVersion}.\n`,
    );
  } catch (error) {
    process.stderr.write(`SDK catalog refresh failed. ${error.message}\n`);
    process.exitCode = 1;
  }
}
