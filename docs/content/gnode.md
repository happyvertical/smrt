# @happyvertical/smrt-gnode

> **Status: `Internal` (`private: true`) — stubs only.** Federation, peer discovery, and WebFinger exchange are **not implemented** in `@happyvertical/smrt-gnode`, and the package is not published to npm. All current methods are placeholder stubs returning empty arrays (`[]`) or `null`. Use `smrt app:create` in `@happyvertical/smrt-cli` for application scaffolding (`smrt gnode create` is a deprecated alias).

smrt federation library placeholder for federated local knowledge bases (gnodes).

## Current Implementation Status

This is a library-stage stub package with no smrt models and no network transport yet:

| Export | Kind | Current Stub Behavior |
| --- | --- | --- |
| `Federation` | Class | `discoverPeers()` and `exchangePeers()` return `[]` |
| `WebFingerProtocol` | Class | `discover()` returns `null` |
| `PeerExchangeProtocol` | Class | `exchange()` returns `[]` |
| `GnodePeer`, `FederationConfig`, `WebFingerResponse` | TypeScript interfaces | Type definitions only |
| `version` | Constant | `'0.1.0'` |

Do not rely on `@happyvertical/smrt-gnode` for peer discovery, WebFinger resolution, or cross-gnode queries until those protocols are implemented.

## Planned Architecture

- WebFinger-based peer discovery (`GET /.well-known/gnode`)
- Peer list exchange (`GET /api/federation/peers`)
- ActivityPub-inspired protocols for cross-gnode queries

## Documentation

See [packages/gnode/README.md](https://github.com/happyvertical/smrt/blob/main/packages/gnode/README.md) for the internal package stub reference.

## Related Packages

- [@happyvertical/smrt-core](./packages/core.md) - Core smrt framework
- [@happyvertical/sql](https://github.com/happyvertical/sdk/tree/main/packages/sql) - Database abstraction layer

## License

MIT
