# @happyvertical/smrt-gnode

> **Status: Experimental — stubs only.** Federation, peer discovery, and WebFinger exchange are **not implemented** in `@happyvertical/smrt-gnode`. All current methods are placeholder stubs returning empty arrays (`[]`) or `null`.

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

See the [smrt-gnode README](./packages/gnode.md) for the current package reference.

## Related Packages

- [@happyvertical/smrt-core](./packages/core.md) - Core smrt framework
- [@happyvertical/sql](https://github.com/happyvertical/sdk/tree/main/packages/sql) - Database abstraction layer

## License

MIT
