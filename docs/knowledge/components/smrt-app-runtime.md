---
type: "Component"
title: "@happyvertical/smrt-app-runtime"
description: "Validated local, self-hosted, and cloud runtime composition for smrt applications"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2027-01-02T16:09:19Z"
audience: "internal"
evidence_level: "manifest-described"
source_revision: "sha256:7aa3467b430287b049dc06f4cbac3fbfbce2ba44da6774898cdbb9d2734cf27a"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/package.json"
    title: "@happyvertical/smrt-app-runtime package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/AGENTS.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/README.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/README.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/application-permissions.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/application-permissions.md"
  - id: "agents-4"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/desktop-signin.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/desktop-signin.md"
  - id: "agents-5"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/keychain-vault-key-store.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/keychain-vault-key-store.md"
  - id: "agents-6"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/local-schema.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/local-schema.md"
  - id: "agents-7"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/owner-approvals.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/owner-approvals.md"
  - id: "agents-8"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/recipe-surfaces.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/recipe-surfaces.md"
  - id: "agents-9"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/self-issuer-mcp.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/self-issuer-mcp.md"
  - id: "agents-10"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/app-runtime/agents/windows-custody.md"
    title: "@happyvertical/smrt-app-runtime packages/app-runtime/agents/windows-custody.md"
---

# @happyvertical/smrt-app-runtime

## Package

- Directory: `packages/app-runtime`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `manifest-described`

## Documentation

- `packages/app-runtime/AGENTS.md`
- `packages/app-runtime/README.md`
- `packages/app-runtime/agents/application-permissions.md`
- `packages/app-runtime/agents/desktop-signin.md`
- `packages/app-runtime/agents/keychain-vault-key-store.md`
- `packages/app-runtime/agents/local-schema.md`
- `packages/app-runtime/agents/owner-approvals.md`
- `packages/app-runtime/agents/recipe-surfaces.md`
- `packages/app-runtime/agents/self-issuer-mcp.md`
- `packages/app-runtime/agents/windows-custody.md`

## Framework dependencies

- [smrt-app-mcp](/components/smrt-app-mcp.md)
- [smrt-approvals](/components/smrt-approvals.md)
- [smrt-config](/components/smrt-config.md)
- [smrt-core](/components/smrt-core.md)
- [smrt-jobs](/components/smrt-jobs.md)
- [smrt-profiles](/components/smrt-profiles.md)
- [smrt-tenancy](/components/smrt-tenancy.md)
- [smrt-users](/components/smrt-users.md)
- [smrt-vitest](/components/smrt-vitest.md)

## SDK dependencies

- `@happyvertical/auth`
- `@happyvertical/encryption`
- `@happyvertical/files`
- `@happyvertical/sql`

## Exports

- `.`
- `./device-entitlements`
- `./i18n/catalogs`
- `./recipe-transactions`
- `./service-account`
- `./sveltekit`
- `./sveltekit-runtime`
- `./vault-device-key`
- `./vault-device-transfer`
- `./vault-key-generation`
- `./vault-key-lifecycle`
- `./vault-key-store`
- `./vault-recovery`
- `./windows-storage`
