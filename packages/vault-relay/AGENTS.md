# SMRT Vault Relay

Blind snapshot relay for the vault tier (#4799, epic #4668): a deployable
service storing encrypted snapshot blobs per account. See
[README.md](README.md) for the protocol, configuration, and deployment.

- **Blind by construction.** Never parse, decrypt, or validate blob content,
  never accept or store key material, and never log bodies, signatures,
  nonces, or account ids (log `accountHandle()` instead). Do not import the CLI
  snapshot framing; blobs are opaque bytes.
- **Order of checks** on every `/v1` route: route match, signature (shape,
  skew, active device of that account, Ed25519, then nonce), `backup.vault`
  entitlement via `requireFeature`, then the body digest and handler. Keep
  authentication failures a single uniform `401`.
- **Lapsed entitlement** (#4819, `gateEntitlement`): only the write routes
  (`isWriteRoute`: begin, chunk upload, commit, device delete) are refused,
  `402 entitlement_lapsed`; list, latest, download, abort and the lease routes
  stay open until `lapseRetentionDays` (default 90) after the lapse the relay
  first recorded (`vault_relay_lapses`), then `410 retention_expired`. Lapsed
  means upgrade-required denial of an account with committed snapshots; never
  entitled or operator-disabled stays `403`. Deletion is only the admin
  `lapse-sweep` (`sweepLapsedAccounts`), audited in the append-only
  `vault_relay_audit`; no device route deletes lapsed data. Do not slide the
  recorded time. The sweep's delete is `removeLapsedSnapshots`: one transaction
  that locks the lapse row and removes the snapshot rows. Chunk rows stay, named
  by a fence row, until their object is deleted; `swept_at` is set only when
  none is left.
- **Security properties are single conditional SQL statements** in
  `metadata-store.ts` (quota reservation, high-water advance, publish, nonce
  insert), portable across SQLite and PostgreSQL. Do not split them into
  read-then-write. Counter drift may only over-count. The high-water advance
  also carries the `maxSequenceJump` bound; the admin reset is the only way
  down. Two decisions are transactions: supersession locks both account
  rows and writes its audit record; the lapse sweep's delete locks the lapse row.
- **Quota and limits** (#4819): the byte reservation credits only what
  retention will prune after this publish; quota never overrides retention. `begin` resumes an identical pending upload. Per-account limits
  apply after the signature check.
- **Account handle** is an HMAC keyed by the configured `handleSecret`
  (`VAULT_RELAY_HANDLE_SECRET`, `relay.accountHandle`); object keys depend on
  it, so it is the same on every replica, never changed, logged or returned.
- **Primary-writer lease** (#4805, `lease-store.ts`, `lease.ts`): one row per
  account; acquire, renew, release, revoke and the commit-time head advance
  are single conditional statements on it. Publishing needs the holder's
  fencing token; the head never moves back (only the operator's high-water
  reset lowers it, to the latest remaining committed snapshot, clearing the
  holder), and the head and latest committed snapshot are never deleted by a
  device (a missing head row means an abandoned upload). A device delete of the
  sole committed snapshot is `409 last_snapshot`, of the newest of several
  `409 head_snapshot`; both are audited as `snapshot_delete_refused`.
- **Object keys** are derived (`v1/<account hash>/<upload uuid>/<index>.<object
  id>`, a fresh object id per write) and checked by `assertObjectKey`; never
  build one from a client string or overwrite a recorded object. Removal of a
  pending upload is conditional on `status = 'pending'`.
- **Schema** (including the lapse and audit tables) comes from `migrateVaultRelayV1` and `migrateVaultRelayLeasesV1` in the deployment migration
  step; request handling only checks table existence. No `@smrt()` models, so
  nothing gains generated REST, CLI, or MCP surfaces.
- **Owner inputs** (quotas, retention, bucket, databases, domain, namespace)
  have no defaults. Do not invent values; do not edit `happyvertical/iac`.

Tests run in-process on SQLite with the filesystem store;
`src/__tests__/postgres.optional.test.ts` runs under `pnpm test:postgres`.
