/**
 * Stands in for `consumer-plugin/artifact-publication` in tests that mock or
 * intercept `node:fs` writes by destination path: every publisher writes its
 * destination directly, so no staging path reaches the assertions. The real
 * publishers are covered by their own tests and on a real file system.
 */
import { writeFileSync } from 'node:fs';

export function publishAtomicArtifact(file: {
  path: string;
  content: string;
}): void {
  writeFileSync(file.path, file.content, { encoding: 'utf-8', flag: 'w' });
}

export function createArtifactExclusive(path: string, content: string): void {
  writeFileSync(path, content, { encoding: 'utf-8', flag: 'wx' });
}

export function publishArtifactIfChanged(
  path: string,
  content: string,
): boolean {
  writeFileSync(path, content, 'utf-8');
  return true;
}

export function publishArtifactFiles(
  files: Array<{ path: string; content: string }>,
): void {
  for (const file of files) writeFileSync(file.path, file.content, 'utf-8');
}
