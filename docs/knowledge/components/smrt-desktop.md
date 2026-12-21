---
type: "Component"
title: "@happyvertical/smrt-desktop"
description: "Versioned sidecar manifest, the runtime bundler and the assistant-plugin launcher for SMRT desktop apps"
status: "stable"
generated:
  by: "smrt/scripts/generate-knowledge-okf.ts"
  at: "2026-12-19T03:15:47Z"
audience: "internal"
evidence_level: "manifest-described"
source_revision: "sha256:f837b04b904733b46ee7477fc405d1ac05b245cde8b7ef50c0a70a376be4b995"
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

## Framework dependencies

- [smrt-app-runtime](/components/smrt-app-runtime.md)
- [smrt-connection-ticket](/components/smrt-connection-ticket.md)
- [smrt-core](/components/smrt-core.md)

## Exports

- `.`
- `./builder`
- `./bundler`
- `./i18n/catalogs`
- `./lan`
- `./launcher`
- `./local-inference`
- `./local-llama`
- `./model-bank`
- `./package.json`
- `./profile`
