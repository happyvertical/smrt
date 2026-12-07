# @happyvertical/smrt-app-cli

Application CLI support for SMRT-based apps.

## Purpose

- Provides reusable app-facing CLI commands, currently centered on authenticated device-code login flows.
- Stores app CLI configuration in a namespaced local config file selected by the consuming app context.
- Intended for downstream apps that need a branded CLI without reimplementing auth polling, config persistence, and server URL handling.

## Patterns

- Keep commands app-agnostic; pass app identity through `CliConfigContext`.
- Treat transient auth polling failures as recoverable until the server-issued expiration window closes.
- Do not persist tokens, server URLs, or app slugs outside the configured local CLI config path.
- Bind persisted bearer tokens to the exact issuer emitted by the device flow
  and to the server selected during login. Never reuse them after either changes.
- The modern bridge targets `mcpPath` (default `/api/mcp`): `createAppCli`
  option, `startMcpBridge({ mcpPath })`, `smrt-mcp-bridge --mcp-path` /
  `SMRT_MCP_PATH`, `smrt-app --mcp-path` / `SMRT_APP_MCP_PATH`. Validate it
  with `resolveMcpPath` (same-server absolute path only) before listening.
  `smrt-mcp-bridge` parses argv with `parseMcpBridgeArgs`: empty, missing or
  repeated value options and an explicit invalid (even empty) path are usage
  errors (exit 2) — never silently the default.
- `./mcp-bridge` (`dist/bin/smrt-mcp-bridge.mjs`, `vite.bridge.config.ts`)
  is the `smrt-mcp-bridge` bin with every dependency inlined: a desktop bundle
  ships it byte for byte, so it must import only Node built-ins.
  `postbuild.mjs` runs it alone and fails the build otherwise.
- `auth sessions` calls `/api/cli/auth/sessions` (smrt-users
  `createAccountSessionHandlers`). Only a session handle goes into a URL.
- Keep command output stream-injectable so tests can assert behavior without writing to the real terminal.

## Gotchas

- This package depends on `@happyvertical/smrt-users` for the server-side auth contract but should not import app-specific user models.
- Device-code login polling should distinguish pending approval, transient server/network failures, expiry, and hard auth rejection.
- Tests should isolate config paths with package-specific environment prefixes.
