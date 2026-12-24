/** The name the owner gave the app, else the product's, else the generic one. */
export function appTitle(
  data: {
    cookbookApp?: { cookbook: { name?: string } } | null;
    productName?: string | null;
  },
  generic: string,
): string {
  return data.cookbookApp?.cookbook.name || data.productName || generic;
}
