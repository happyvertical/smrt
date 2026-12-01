# @happyvertical/smrt-product-kit

Product features delivered by configuration. A product that is given the
variables of a binding gets the feature; with them unset it is off. Each
feature is a subpath so you import only what you use.

Agent/developer guidance: [AGENTS.md](./AGENTS.md).

## Install

```bash
pnpm add @happyvertical/smrt-product-kit
```

## Support (`/support`)

In-app support for the product's server: the browser talks to the product's
own `/api/support/*` routes, and the kit signs and forwards to Work. The browser
never sees the Work secret.

Variables (provided by the `support` binding; nothing else is read):

| Variable | Meaning |
|---|---|
| `WORK_SUPPORT_URL` | Origin of the Work deployment |
| `WORK_SUPPORT_PRODUCT_KEY` | This product's key in Work |
| `WORK_SUPPORT_SECRET` | Shared signing secret |

SvelteKit hook example:

```ts
// src/hooks.server.ts
import { createSupportHandler } from '@happyvertical/smrt-product-kit/support';

const support = createSupportHandler({
  // Your session lookup; return null when nobody is signed in.
  authenticate: async (request) => {
    const user = await getUser(request);
    return user
      ? { externalUserId: user.id, displayName: user.name, email: user.email, isAnonymous: false }
      : null;
  },
  clientIp: (request) => request.headers.get('x-real-ip') ?? undefined,
});

export const handle = async ({ event, resolve }) =>
  (await support(event.request)) ?? resolve(event);
```

Routes (under `/api/support`, configurable with `basePath`):

| Route | Purpose |
|---|---|
| `GET /status` | `{ enabled }` so a UI can hide itself |
| `POST /guest-session` | Mint a guest token for signed-out visitors |
| `POST /requests`, `GET /requests` | Submit and list the caller's cases |
| `GET /requests/:id`, `POST /requests/:id/messages` | Read and reply |
| `POST /transcribe` | Transcribe a short voice clip |
| `POST /claim` | Move a guest's cases to the signed-in account |
| `GET /admin/cases[...]` | Product-admin tier; 404 unless `authorizeAdmin` is passed |

Guests send the token as `Authorization: Bearer sg1....` or
`x-support-guest-token`. Request bodies are capped at 14 MiB. For tests use
`createInMemorySupportClient` from `@happyvertical/smrt-product-kit/support/testing`
with `createSupportHandler({ client })`.
