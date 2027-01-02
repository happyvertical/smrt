---
type: "Component"
title: "@happyvertical/smrt-desktop"
description: "Versioned sidecar manifest, the runtime bundler and the assistant-plugin launcher for smrt desktop apps"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2027-01-02T16:09:19Z"
audience: "internal"
evidence_level: "manifest-described"
source_revision: "sha256:e9654c560ee441fb745796e704985f4544a0b7d2f22bef48c3fb504d93b2dfb9"
sources:
  - id: "manifest"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/package.json"
    title: "@happyvertical/smrt-desktop package manifest"
  - id: "agents"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/AGENTS.md"
    title: "@happyvertical/smrt-desktop packages/smrt-desktop/AGENTS.md"
  - id: "agents-2"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/README.md"
    title: "@happyvertical/smrt-desktop packages/smrt-desktop/README.md"
  - id: "agents-3"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/agents/built-apps.md"
    title: "@happyvertical/smrt-desktop packages/smrt-desktop/agents/built-apps.md"
  - id: "agents-4"
    resource: "https://github.com/happyvertical/smrt/blob/main/packages/smrt-desktop/agents/managed-llama.md"
    title: "@happyvertical/smrt-desktop packages/smrt-desktop/agents/managed-llama.md"
---

# @happyvertical/smrt-desktop

## Package

- Directory: `packages/smrt-desktop`
- Private: no
- Object source: `domain-artifact`
- Evidence level: `manifest-described`

## Documentation

- `packages/smrt-desktop/AGENTS.md`
- `packages/smrt-desktop/README.md`
- `packages/smrt-desktop/agents/built-apps.md`
- `packages/smrt-desktop/agents/managed-llama.md`

## Framework dependencies

- [smrt-access-relay](/components/smrt-access-relay.md)
- [smrt-app-runtime](/components/smrt-app-runtime.md)
- [smrt-connection-ticket](/components/smrt-connection-ticket.md)
- [smrt-core](/components/smrt-core.md)

## Exports

- `.`
- `./builder`
- `./bundler`
- `./host`
- `./i18n/catalogs`
- `./lan`
- `./launcher`
- `./local-inference`
- `./local-llama`
- `./managed-local-model`
- `./model-bank`
- `./package.json`
- `./profile`
- `./remote`
