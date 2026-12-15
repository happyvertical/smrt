// The registered `test:postgres` suite (CI's "Registered PostgreSQL Suites"
// lane): the engine on a database server. Each file runs on an in-process
// PGlite (its twin) and, when SMRT_TEST_POSTGRES_URL is set, on the real
// server. They are excluded from `vitest.config.ts` and
// `vitest.pglite.config.ts` so the PGlite pass runs once, here, not three
// times. The low-level document ledger also runs in the ordinary suite on
// SQLite and PGlite. Run it with `pnpm test:postgres`.
import { defineConfig } from 'vitest/config';
import base from './vitest.config.ts';

export const POSTGRES_SUITES = [
  'src/engine/postgres-server.test.ts',
  'src/engine/postgres-drafts.test.ts',
  'src/engine/portable-export-postgres.test.ts',
  'src/engine/postgres-claim-connection.test.ts',
  'src/engine/broker-roles.postgres.test.ts',
  'src/engine/broker-pool.postgres.test.ts',
  'src/engine/runtime-login.postgres.test.ts',
  'src/engine/runtime-rls.postgres.test.ts',
  'src/engine/store-in-swap.test.ts',
  'src/lib/server/hosted-inference-postgres.test.ts',
  'src/lib/server/storage-metering-postgres.test.ts',
  'src/lib/server/shell-rls.postgres.test.ts',
  'src/lib/server/guest-rls.postgres.test.ts',
  'src/lib/server/migrate-schema.postgres.test.ts',
  'src/engine/postgres-feed-stream.test.ts',
  'src/engine/document-issuance.test.ts',
  'src/engine/runtime-document-workflow.test.ts',
];

const baseTest = (base as { test?: Record<string, unknown> }).test ?? {};

export default defineConfig({
  ...base,
  test: {
    ...baseTest,
    include: POSTGRES_SUITES,
    exclude: ['**/node_modules/**'],
  },
});
