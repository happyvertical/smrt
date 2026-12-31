import { describe, expect, it } from 'vitest';
import * as objects from '../index.js';

/**
 * Starter unit test for the `src/lib/objects` barrel module.
 *
 * A newly scaffolded app registers zero `@smrt()` objects by default.
 * When authoring domain models under `src/lib/modules/<domain>/models/`
 * (re-exported through `src/lib/objects/index.ts`), add `@smrt()` model
 * and minimal-row isolated-DB tests (using `createIsolatedTestDb` from
 * `@happyvertical/smrt-vitest`) alongside each module's `__tests__/`
 * directory rather than declaring `@smrt()` classes directly inside test
 * files under `src/lib/objects/`.
 */
describe('objects barrel module', () => {
  it('loads cleanly as an object export map', () => {
    expect(objects).toBeDefined();
    expect(typeof objects).toBe('object');
  });
});
