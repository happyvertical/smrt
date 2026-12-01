# @happyvertical/smrt-support-contract

Public wire contract for HappyVertical Work's signed product support intake
API: DTOs and limits (`types.ts`), the HMAC signing and verification helper
(`signing.ts`), the hosted support registry DTOs (`registry.ts`), and a thin
fetch client (`client.ts`). Work's route handlers import the same types and
verifier, and `@happyvertical/smrt-product-kit/support` builds on the client,
so the wire contract has one owner and cannot drift between the two sides.

Lifted from `@happyvertical/work-support-contract` 0.3.0
(happyvertical.com, `packages/work-support-contract`, commit
`80fb450aca747f10ce98171b5a8758678cc8e2ad`). It is published to the public
npm registry so Docker builds resolve it without registry credentials; no
product may vendor a copy.

## Rules

- Zero runtime dependencies beyond `node:crypto` and global `fetch`. It is a
  leaf: no runtime dependency on another smrt package (`smrt-core` is a build-time devDependency only, for the shared vite config).
- Changes are additive. A new field or route is optional on the wire; a
  signature, header name or path change breaks every deployed product.
- Never put Work internals (tenant ids, profile ids, AI-run data, internal
  events, compensation) into a DTO. Everything here is product-visible.
- `registry.ts` DTOs never carry a tenant id.
- Keep behaviour in step with the Work side when `types.ts`, `signing.ts` or
  the paths change; the signing vectors in `signing.test.ts` pin the format.

## Commands

```bash
pnpm --filter @happyvertical/smrt-support-contract build
pnpm --filter @happyvertical/smrt-support-contract test
pnpm --filter @happyvertical/smrt-support-contract typecheck
```
