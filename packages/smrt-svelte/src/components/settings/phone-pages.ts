/**
 * Whether a paired phone may open a path of the app: the list its phone
 * listener serves, read the same way (smrt-desktop README, "Pages on the
 * phone"). It only keeps links from leading nowhere; the listener decides.
 */
export function opensOnPhone(pages: readonly string[], path: string): boolean {
  return pages.some((entry) =>
    entry !== '/' && entry.endsWith('/')
      ? path.startsWith(entry) && path !== entry
      : path === entry,
  );
}
