/** Package identity follows its npm name, never its translated heading. */
export function packageCaptionMessageKey(
  packageName: string,
  description = false,
): string | undefined {
  const match = /^@happyvertical\/smrt-([a-z0-9-]+)$/.exec(packageName);
  return match
    ? `${match[1].replaceAll('-', '_')}.package.${description ? 'description' : 'label'}`
    : undefined;
}
