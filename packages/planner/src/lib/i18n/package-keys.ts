/** Package identity follows its npm name, never its translated heading. */
export function packageCaptionMessageKey(
  packageName: string,
  description = false,
): string | undefined {
  const match = /^@happyvertical\/(?:smrt-([a-z0-9-]+)|(smrter))$/.exec(
    packageName,
  );
  const pkg = match?.[1] ?? match?.[2];
  return pkg
    ? `${pkg.replaceAll('-', '_')}.package.${description ? 'description' : 'label'}`
    : undefined;
}
