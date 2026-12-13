# @happyvertical/smrt-attention

Projects attention items from product sources. Import the read contract from
the package root and the Svelte components from `./svelte`. See [README.md](README.md)
for integration and failure handling.

- Construct the tenant and recipient from the authenticated server context.
  The product source authorizes access to every record and owns all commands.
- The aggregator rejects the entire result on source failure, malformed data,
  scope mismatch or duplicate identity. Keep normalization DB-free and project
  only declared fields.
- The shared Svelte components render trusted projection data. Host snippets
  supply source-specific content and actions.

## Validation

```bash
pnpm --filter @happyvertical/smrt-attention test
pnpm --filter @happyvertical/smrt-attention typecheck
pnpm --filter @happyvertical/smrt-attention build
pnpm --filter @happyvertical/smrt-attention verify:pack
```
