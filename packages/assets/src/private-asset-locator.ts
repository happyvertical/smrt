const PREFIX = 'asset-private:/';
const SEGMENT = '[A-Za-z0-9][A-Za-z0-9_-]{0,127}';
const LOCATOR = new RegExp(
  `^${PREFIX}(${SEGMENT})/(${SEGMENT})/(${SEGMENT})/(${SEGMENT})\\.([a-z0-9]{1,16})$`,
);

export function isPrivateAssetLocator(locator: string): boolean {
  return locator.toLowerCase().startsWith('asset-private:');
}

/** Parse the canonical locator for bytes held in a standalone private database. */
export function parsePrivateAssetLocator(locator: string): {
  tenantId: string;
  ownerProfileId: string;
  typeSlug: string;
  assetId: string;
} {
  const match = LOCATOR.exec(locator);
  if (!match || match[0] !== locator)
    throw new Error('Invalid private asset storage locator');
  const [, tenantId, ownerProfileId, typeSlug, assetId] = match;
  return { tenantId, ownerProfileId, typeSlug, assetId };
}

export function makePrivateAssetLocator(
  tenantId: string,
  ownerProfileId: string,
  typeSlug: string,
  assetId: string,
  extension: string,
): string {
  const locator = `${PREFIX}${tenantId}/${ownerProfileId}/${typeSlug}/${assetId}.${extension}`;
  const parsed = parsePrivateAssetLocator(locator);
  if (
    parsed.tenantId !== tenantId ||
    parsed.ownerProfileId !== ownerProfileId ||
    parsed.typeSlug !== typeSlug ||
    parsed.assetId !== assetId
  )
    throw new Error('Invalid private asset storage locator');
  return locator;
}
