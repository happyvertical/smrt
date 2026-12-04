import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Prepare the owning Kit config for App Shell sources imported by DOM tests. */
export function setup(): void {
  execSync('pnpm exec svelte-kit sync', {
    cwd: fileURLToPath(new URL('../../../app-shell/', import.meta.url)),
    stdio: 'inherit',
  });
}
