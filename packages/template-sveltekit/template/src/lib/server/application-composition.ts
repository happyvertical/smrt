export async function appCookbook(
  root: string,
): Promise<{ policies: readonly unknown[] } | undefined> {
  const { hasCookbook, loadCookbookApp } = await import(
    '@happyvertical/smrt-svelte/cookbook/server'
  );
  if (!(await hasCookbook(root))) return undefined;
  return (await loadCookbookApp({ root })).cookbook;
}
