import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { openDb } from './helpers/fixture.js';
import { serviceSuite } from './service-suite.js';

let db: DatabaseInterface;
serviceSuite(
  'roadmap service (sqlite)',
  async () => {
    db = await openDb();
    return db;
  },
  async () => {
    await (db as { close?: () => Promise<void> }).close?.();
  },
);
