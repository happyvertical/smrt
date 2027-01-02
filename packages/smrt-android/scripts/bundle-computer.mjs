import { join, resolve } from 'node:path';
import { bundleComputer } from '../../smrt-mobile/src/computer/bundle.mjs';

await bundleComputer(
  join(import.meta.dirname, 'computer-main.mjs'),
  process.argv[2] ? resolve(process.argv[2]) : join(import.meta.dirname, '../dist/computer'),
);
