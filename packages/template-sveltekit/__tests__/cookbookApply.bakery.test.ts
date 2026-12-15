import { describe, it } from 'vitest';
import {
  proveCookbookApply,
  proveProductionStarter,
} from './support/cookbookApplyProof.js';

describe('complete bundled cookbook hosts', () => {
  it.each(['bakery'])(
    'applies and boots a second %s host with signed-in sections and settings',
    proveCookbookApply,
    600_000,
  );
});

it(
  'builds and serves a fresh production starter without smrt.cookbook.json',
  () => proveProductionStarter('bakery'),
  600_000,
);
