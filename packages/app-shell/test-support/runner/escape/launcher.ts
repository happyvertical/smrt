// TEST ONLY: the real launcher (uid, rlimits, empty environment, stdio, reap),
// but the child has none of Node's own restrictions, as code that escaped from
// V8 itself would not. Takes the place of `src/runner/isolated-launcher.ts` in
// the supervisor of the escape bundle; the rest of that supervisor is real.
import { IsolatedLauncher as Real } from '../../../src/runner/isolated-launcher.ts';
import type { LaunchedChild } from '../../../src/runner/slot.ts';

export class IsolatedLauncher extends Real {
  override launch(): LaunchedChild {
    return this.spawnAs([], 'child.mjs', []);
  }
}
