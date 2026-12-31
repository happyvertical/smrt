# @happyvertical/smrt-gnode

Federation library placeholder for inter-gnode peer-to-peer discovery and communication.

**Status: Quarantined private stub (`private: true`, unimplemented `0.1.0` stubs, `#6632` — removed from lockstep npm releases and not published to npm).**

All runtime exports (`Federation`, `WebFingerProtocol`, `PeerExchangeProtocol`, `version = '0.1.0'`) are unimplemented stubs returning `[]` or `null`, and `smrt gnode` creation commands (`smrt gnode create`, `smrt gnode list-templates`) are deprecated legacy aliases rather than supported federation workflows. Any future implementation requires an approved multi-consumer **L3 Graduation Gate RFC**.

## Recommended Project Bootstrap

Builders starting or configuring an smrt application should use the supported CLI workflows in `@happyvertical/smrt-cli` instead of `gnode`:

- **`smrt init`** — initialize smrt configuration (`smrt.config.ts`), runtime wiring, and dependencies in an existing SvelteKit project.
- **`smrt cookbook apply`** — scaffold an application from a starter cookbook blueprint (`*.cookbook.json`).
- **`smrt app:create`** — create a project from a standalone template package (`smrt gnode create` is a deprecated alias).

## Prerequisites

- Node.js `>=26.0.0`
- pnpm `>=11.13.1`

## Intent

Gnodes were proposed as federated local knowledge bases. This internal workspace package reserves protocol types for future P2P discovery and cross-gnode communication. No smrt models are present — this is a private stub package and is not published to npm.

## Exports (Unimplemented `0.1.0` Stubs)

### Classes

| Export | Status | Description |
|--------|--------|------------|
| `Federation` | Unimplemented stub | Peer discovery and exchange placeholder. `discoverPeers()` and `exchangePeers()` return `[]` |
| `WebFingerProtocol` | Unimplemented stub | `.well-known/gnode` discovery placeholder. `discover()` returns `null` |
| `PeerExchangeProtocol` | Unimplemented stub | `/api/federation/peers` peer list exchange placeholder. `exchange()` returns `[]` |

### Types

| Export | Description |
|--------|------------|
| `GnodePeer` | Peer descriptor: `url`, `name`, `discoveredAt`, `lastSeen?` |
| `FederationConfig` | Config: `enabled`, `discoverability`, `peers`, `autodiscovery`, `peerExchange` |
| `WebFingerResponse` | WebFinger response: `subject`, `links[]` |

### Constants

| Export | Status | Description |
|--------|--------|------------|
| `version` | Stub constant | Hardcoded stub version string (`'0.1.0'`) |

## Planned Architecture (Not Implemented)

- WebFinger-based peer discovery via `GET /.well-known/gnode`
- Peer exchange protocol via `GET /api/federation/peers`
- ActivityPub-inspired cross-gnode queries

## Dependencies

Workspace-only stub package requiring Node.js `>=26.0.0`.
