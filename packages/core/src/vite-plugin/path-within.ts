/**
 * Whether `file` lies inside `directory`, for paths that may mix separators.
 *
 * The manifest records object file paths with forward slashes, while a project
 * root from `process.cwd()` or `path.join` is native: on Windows the two never
 * share a prefix (`D:/app/src/x.ts` against `D:\app`), so a plain `startsWith`
 * treats every local object as foreign (#6312). Both sides are compared with
 * forward slashes and a directory boundary (`/app/web` does not contain
 * `/app/web-other/x.ts`); a Windows drive letter is compared without case.
 */
export function isPathWithin(directory: string, file: string): boolean {
  const dir = slashPath(directory).replace(/\/+$/, '');
  const target = slashPath(file);
  return dir !== '' && target.startsWith(`${dir}/`);
}

/** Forward slashes, single separators, an upper-case drive letter. */
export function slashPath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/(?<!^)\/{2,}/g, '/')
    .replace(/^([a-z]):/, (_, drive: string) => `${drive.toUpperCase()}:`);
}
