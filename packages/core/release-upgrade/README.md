# Historical release upgrade evidence

The release upgrade gate restores published PostgreSQL snapshots, seeds their model tables, and checks migration convergence and leftover columns. Use `retained-source-tables.json` for a former model table that remains as a read-only migration or rollback source. This file is specific to the rehearsal. Fresh installs continue to create only active model and framework tables.

Each declaration names the source table, the declaring package, the exact former models recorded in every supported published owners overlay, and either the active model/table pairs receiving the copied data or `removedPackage: true` for a package that has left the workspace. The rehearsal compares the restored source with the published snapshot and requires the upgrade to preserve its columns, constraints, indexes, and complete seeded rows. Current model tables, framework tables, and tables declared for removal still follow their existing checks.

Projects retains `issues` and `comments` as operator-only migration sources. The package's WorkItem migration instructions describe when to stop legacy writers, run the copy, and resume writes on the canonical tables.


The seven App Shell tables remain operator-owned archives for application migration or rollback. A removed package cannot specify framework targets. The gate checks the workspace inventory and registered former owners before accepting that declaration. It then applies the same schema and row comparisons used for a backfill source. Keep the original database backed up and stop legacy writers before moving data with the owning application. The rehearsal does not perform or certify that external migration.
