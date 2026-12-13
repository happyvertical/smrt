# @happyvertical/smrt-app-cli

Reusable, application-branded CLI support for s-m-r-t apps. It combines resource
discovery, generated command invocation, device-code authentication, local
configuration, and an MCP stdio bridge without coupling the CLI to one app.

Use this package when a deployed s-m-r-t application should expose a branded
`<app> <resource> <command>` CLI. Use
[`@happyvertical/smrt-cli`](../cli/README.md) for framework development,
schema, and code-generation commands.

## Installation

```bash
pnpm add @happyvertical/smrt-app-cli
```

Node.js 26 or newer is required.

The published package also exposes a configuration-driven `smrt-app` binary.
It lets policy runners and app operators use the canonical CLI outside a
consumer repository without maintaining a branded wrapper:

```bash
SMRT_APP_NAME=work \
SMRT_APP_ENV_PREFIX=WORK \
SMRT_APP_CONFIG_DIR=happyvertical-work \
SMRT_APP_DEFAULT_SERVER_URL=https://work.example \
pnpm dlx --package @happyvertical/smrt-app-cli@X.Y.Z \
  smrt-app -- auth status
```

Pin the exact published package version in automation. The four application
settings are required and are non-secret; command arguments after `--` are
forwarded unchanged to `createAppCli`. The same values may be passed as
`--name`, `--env-prefix`, `--config-dir`, and `--default-server-url` before the
delimiter. Invalid or incomplete configuration fails before the CLI performs
network or credential access. The executable also applies the HTTPS/loopback
policy to the effective server URL selected from app-specific environment or
persisted configuration, and to command-level server overrides.

To run the same CLI's stdio MCP bridge, configure its explicit identity and
select bridge mode:

```bash
SMRT_APP_NAME=work \
SMRT_APP_ENV_PREFIX=WORK \
SMRT_APP_CONFIG_DIR=happyvertical-work \
SMRT_APP_DEFAULT_SERVER_URL=https://work.example \
SMRT_APP_MCP_SERVER_NAME=work-mcp \
SMRT_APP_MCP_SERVER_VERSION=1.0.0 \
smrt-app --stdio-mcp
```

`SMRT_APP_*` is reserved for non-secret executable configuration. Runtime
credentials continue to use the app-specific environment/config resolution
implemented by `createAppCli`; never pass bearer tokens as executable options.

## Quick start

```ts
#!/usr/bin/env node
import { createAppCli } from '@happyvertical/smrt-app-cli';

const cli = createAppCli({
  name: 'acme',
  defaultServerUrl: 'https://app.acme.test',
});

await cli.run(process.argv.slice(2));
```

The resulting CLI includes:

```text
acme auth login [--server <url>] [--no-open]
acme auth status
acme auth logout
acme auth sessions [list]          # your own sign-in sessions
acme auth sessions revoke <handle> # sign one out
acme resources [--json] [--debug]
acme mcp
acme <resource> <command> [flags]
acme <resource> --help
acme <resource> <command> --help
```

Resources and their commands are discovered from the app's `/_resources`
surface. JSON Schema becomes CLI flags, while unsupported schema shapes are
reported instead of silently guessed. `--help` lists a resource's commands, or
prints one command's usage, description and every field with its type,
required flag, enum, default and description (nested fields indented), without
calling the action.

## Discovery conformance artifact

`createResourceListHandler()` includes an `artifact` beside the compatible
`user`, `warnings`, and `resources` response fields. The artifact has a stable
schema selector, version, canonical ordering, and a `sha256:<hex>` digest. The
CLI validates it before using its embedded discovery payload.

For a released downstream app, install the exact published
`@happyvertical/smrt-users` version and pin a captured artifact like this:

```ts
import {
  validateDiscoveryConformanceArtifact,
} from '@happyvertical/smrt-users/app-contract';

const response = await fetch('https://app.example/api/_resources');
const body = await response.json();
const artifact = validateDiscoveryConformanceArtifact(body.artifact);

console.log(artifact.schema, artifact.version, artifact.integrity.digest);
// Store all three selectors and the canonical JSON in your packaged-runtime test.
```

The result contract embedded in the artifact names the common `code`,
`message`, `details`, `retryable`, `correlationId`, `idempotencyKey`, and
`expectedVersion` metadata. `mcp tools` and `mcp call` print this as a JSON
success/error envelope. HTTP failures may use either a conventional top-level
metadata object or `{ error: metadata }`; both normalize to that same shape.
Generated action failures use the latter form with
`{ error: { ok: false, code, message, status, ... } }`; the CLI reports the
HTTP status beside that normalized metadata.
The stdio bridge carries it in MCP `_meta` under
`io.happyvertical/smrt`. It deliberately does not synthesize MCP
`structuredContent`.

## Remote MCP client commands

`<app> mcp tools` lists and `<app> mcp call <tool> '<json>'` invokes tools on a
deployed app's modern MCP endpoint (Streamable HTTP at exactly `/api/mcp`, or
`mcpPath`), printing the JSON result. Flags:

- `--url <server>` targets a server other than the configured one.
- `--token-env <NAME>` reads the bearer token from that environment variable.
  The token is never printed: it is scrubbed from stdout and stderr, and
  errors name only the variable. An explicit token requires an HTTPS (or
  loopback) `--url`. Without it the stored login token is used.
- `--mcp-path <path>` overrides the same-server MCP route.
- `--legacy-rest` opts in to the deprecated `<mcpPath>/tools` and
  `<mcpPath>/call` REST routes and their result envelope.
- `--confirm` (`mcp call` only) sets `confirm: true` in the call arguments for
  outbound or destructive tools. It is never added unless passed, and the
  arguments must be a JSON object. A `"confirm": true` already present in
  the JSON passes through unchanged.

```bash
WORK_OWNER_TOKEN=... acme mcp call send_invoice '{"id":"inv_1"}' \
  --url https://work.example.com --token-env WORK_OWNER_TOKEN --confirm
```

## Add an app-specific command

```ts
const cli = createAppCli({
  name: 'acme',
  extraCommands: [
    {
      name: 'doctor',
      description: 'Check the deployed app',
      async run(_args, context) {
        const health = await context.requestJson('/api/health');
        context.stdout.write(`${JSON.stringify(health, null, 2)}\n`);
      },
    },
  ],
});
```

App-specific commands win over built-ins. Avoid names that may collide with a
discovered resource slug.

## MCP bridge

The same app CLI can expose the deployed application's MCP surface to local
stdio clients:

```ts
await cli.startMcpBridge({ name: 'acme-mcp', version: '1.0.0' });
```

The bridge forwards to `/api/mcp` by default. When the app mounts its MCP
route elsewhere, set `mcpPath` on `createAppCli()` or pass it per call
(`startMcpBridge({ mcpPath: '/mcp' })`). The binaries take `--mcp-path=/mcp`
(`smrt-mcp-bridge`, or `SMRT_MCP_PATH`) and `--mcp-path` / `SMRT_APP_MCP_PATH`
(`smrt-app`). The path must be same-server and absolute.

### Agent credentials and `auth status`

`auth status` asks the session endpoint who the token belongs to. A durable
agent credential is not a session, and apps commonly refuse it there, so the
command would report `authenticated: false` for a valid token. Set
`agentStatusPath` on `createAppCli()` (`--agent-status-path` /
`SMRT_APP_AGENT_STATUS_PATH` for `smrt-app`) to the app's same-server
credential-introspection route, for example
`/api/tracker/agent-credentials/self`. When the session check fails, `auth
status` then calls that route and prints `authenticated: true`,
`kind: "agent-credential"`, and the route's JSON body (agent slug,
capabilities, expiry). If the route also rejects the token, the original
session error is reported unchanged.

For a local-profile s-m-r-t app, mint a credential with
`smrt app token --scopes <scope>` in the app checkout. The token is printed
once. Then give the bridge the loopback server and that token through the
app's environment prefix. This Claude Desktop entry is an example:

```json
{
  "mcpServers": {
    "notes": {
      "command": "npx",
      "args": ["smrt-mcp-bridge", "--env-prefix=NOTES", "--mcp-path=/mcp"],
      "env": {
        "NOTES_SERVER_URL": "http://127.0.0.1:5173",
        "NOTES_TOKEN": "smrt_mcp_…"
      }
    }
  }
}
```

The token is sent only when `<PREFIX>_SERVER_URL` matches the target server.
Revoke a token with `smrt app token revoke <id>`.

For a desktop bundle, `@happyvertical/smrt-app-cli/mcp-bridge`
(`dist/bin/smrt-mcp-bridge.mjs`) is the same binary as one self-contained
file that imports only Node built-ins; pass its path to `smrt desktop bundle
--bridge`.

The package also ships the generic `smrt-mcp-bridge` binary. The remote app
surface is typically mounted with
[`@happyvertical/smrt-app-mcp`](../smrt-app-mcp/README.md).
The binary rejects non-loopback plaintext HTTP origins before resolving or
sending stored credentials; use HTTPS for remote application servers.

The default native MCP bridge preserves upstream tool catalog order and forwards
`tools/list`, `tools/call`, `resources/list`, and `resources/read` through SDK v2.
Tool catalogs and resource responses use a zero TTL with `private` cache scope
so subsequent requests recheck upstream authorization. The bridge uses the
configured local app credentials and never opts into shared caching.

Only the explicit `transport: 'legacy-rest'` compatibility mode sorts its
`tools/list` catalog by tool name and emits a one-day `private` cache lifetime.
That mode uses the REST-shaped tools endpoints and does not forward resources.

## Configuration and authentication

- `name` supplies the display name and default environment-variable prefix.
- `envPrefix` overrides that prefix; `configDir` overrides the local config
  namespace.
- `defaultServerUrl` is used only when neither environment nor stored config
  supplies a server.
- Device-code login distinguishes pending approval, expiry, transient network
  failure, and hard rejection.
- Tokens and server configuration stay in the app-specific local config path.
- Device-flow responses identify their issuer. Tokens are keyed by that exact
  issuer and are not reused when the configured server changes.

For standards-based remote MCP OAuth registration, use
`registerMcpClient()` (Client ID Metadata Document first, executable RFC 7591
DCR fallback with `application_type`) and follow the
[remote MCP authorization guide](../../docs/content/architecture/remote-mcp-authorization.md).

## Public API

| Export | Purpose |
| --- | --- |
| `createAppCli()` | Build the branded CLI and MCP bridge |
| `createMcpStdioBridge()` / `runMcpStdioBridge()` | Lower-level bridge control |
| `fetchResourceList()` | Fetch the deployed resource catalog |
| `invokeCommand()` | Invoke one generated resource command |
| `buildFlagParser()` | Convert supported JSON Schema to flags |
| `loadCliConfig()` / `saveCliConfig()` | Read and write namespaced CLI config |
| `resolveMcpClientRegistration()` | Inspect the selected Client ID Metadata or DCR path |
| `registerMcpClient()` | Use Client ID Metadata or execute the DCR fallback |

## Development

```bash
pnpm --filter @happyvertical/smrt-app-cli test
pnpm --filter @happyvertical/smrt-app-cli typecheck
pnpm --filter @happyvertical/smrt-app-cli build
```

Maintainer patterns and authentication invariants are documented in
[`AGENTS.md`](./AGENTS.md).

For remote deployments with a known OAuth issuer, set
`CliConfigContext.expectedCredentialIssuer` to its exact identifier. Stored
credentials must match both server and issuer; environment credentials also
require `${PREFIX}_TOKEN_ISSUER`. This does not replace the terminal device
flow with browser OAuth. See the
[remote authorization contract](../../docs/content/architecture/remote-mcp-authorization.md).

### Generate local desktop plugin metadata

Use `generateDesktopPluginArtifacts` in the product's packaging step. Pass
public product metadata from the portable plugin manifest, such as the
[checked-in Kitchen manifest](../../plugins/smrt-kitchen/plugin.json). The
required fields are `name` (lowercase letters, digits and single hyphens),
`version` (SemVer), `description`, and `author.name`. The optional
`extensions["com.openai"].interface.displayName` defaults to `name`.

```ts
import { generateDesktopPluginArtifacts } from '@happyvertical/smrt-app-cli';

const files = generateDesktopPluginArtifacts(productManifest, {
  platform: 'darwin',
  executable: 'server/smrt-mcp-launcher',
});
```

The result maps distribution-root-relative paths to deterministic UTF-8 JSON.
Materialize the files in a fresh staging directory. Place the executable under
the same `server/` path in each plugin directory. Run the generator for the
target platform (`darwin`, `win32`, or `linux`), using an `.exe` launcher
filename for Windows. The launcher
must resolve the installed app's bundled runtime and obtain local authorization
at launch. The generator reads public metadata only and takes no environment,
MCP arguments, endpoint, or authentication configuration.

- `claude-desktop/<name>/manifest.json` is the binary extension manifest in
  the staging directory for `mcpb pack`. Include the executable when packing.
  The manifest declares the target platform and resolves the launcher from the
  installed extension directory.
  [Claude Desktop Extensions](https://www.anthropic.com/research/desktop-extensions) ·
  [MCPB manifest format](https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md)
- `plugins/<name>/plugin.json` and `mcp.json` are the portable ChatGPT
  desktop plugin, listed in `.agents/plugins/marketplace.json`.
  [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) ·
  [Desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only) ·
  [Agent Plugins stdio path rules](https://agent-plugins.org/plugin-authors/mcp-servers#stdio-commands-and-paths)
- `plugins/<name>/.claude-plugin/plugin.json` and
  `.claude-plugin/marketplace.json` provide Claude Code marketplace
  compatibility. Claude Desktop installs the MCPB extension from the separate
  staging directory.
  [Claude Code marketplaces](https://code.claude.com/docs/en/plugin-marketplaces)

Each generated catalog contains one entry. For a shared catalog, merge the
entry into the catalog maintained by the packager. Live installation and
execution in Claude Desktop and ChatGPT desktop require the production
launcher and separate host verification.

### Generated local-client setup

`generateLocalMcpSetup({name,command,args})` renders Claude Code's shell-quoted
`claude mcp add`, Claude Desktop/`.mcp.json` JSON and Codex TOML for an existing
owner-authorized stdio launcher. Pass public executable/launcher paths only,
never a bearer. `CliConfigContext.configPath` lets the app write its private
connection directly through `saveCliConfig` without mutating process environment.
Modern stdio bridges advertise `tools.listChanged` and poll the stateless upstream
catalog every two seconds (including pages). Changed descriptors, revocation and
recovery invalidate discovery; close clears the timer. No shared catalog cache.

## Commands without a published schema

When a custom action publishes no input schema (for example an action that
takes an untyped option bag), its command accepts only a positional JSON
payload. The CLI prints a one-line stderr hint to that effect only when no
payload was passed; passing one is silent. GET payloads travel as query
strings, so every value is a string: the server must coerce numbers itself.
