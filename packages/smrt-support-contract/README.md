# @happyvertical/smrt-support-contract

The public wire contract for HappyVertical Work's signed product support
intake API: request and response types, limits and validators, the HMAC
request signing and verification helper, and a thin fetch client. Products
that submit support cases to Work depend on this package (usually through
[`@happyvertical/smrt-product-kit`](../smrt-product-kit/README.md)) instead of
vendoring a copy, and it resolves from the public npm registry with no
credentials, so unauthenticated Docker builds work.

Agent/developer guidance: [AGENTS.md](./AGENTS.md).

## Install

```bash
pnpm add @happyvertical/smrt-support-contract
```

## Usage

```ts
import { createSupportClient } from '@happyvertical/smrt-support-contract';

const support = createSupportClient({
  baseUrl: process.env.WORK_SUPPORT_URL,
  productKey: process.env.WORK_SUPPORT_PRODUCT_KEY,
  secret: process.env.WORK_SUPPORT_SECRET,
});

await support.submit({
  submissionId: 'case-1',
  subject: 'Cannot sign in',
  description: 'The sign-in button does nothing on the home page.',
  externalUser: { id: 'user-1' },
});
```

Signing is exposed separately for servers that verify requests:
`signSupportRequest(productKey, input)` and `verifySupportSignature(input)`.
Signatures bind the timestamp, method, path with query and the body, and are
valid for 300 seconds of clock skew.

## Origin

Lifted from `@happyvertical/work-support-contract` 0.3.0
(`packages/work-support-contract` in happyvertical.com, commit
`80fb450aca747f10ce98171b5a8758678cc8e2ad`).
