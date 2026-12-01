# #5838 dependency advisory repair

High risk: dependency/security boundary and tar major API migration. No new audit suppression. Base 5993a39954c4 has two unignored high advisories (live audit exit1).

| Behavior/invariant | Trigger / positive | Negative/failure | Actor/context | Executor/runtime | Dialects | Contract edge | Evidence/check |
|---|---|---|---|---|---|---|---|
| Patched dependency graph | Every resolved ws8 >=8.23 and tar >=8.0.4 | No overlapping old override can select a vulnerable target | All 204 original ws paths (201 deduplicated reverse-query leaves after convergence); sole tar CLI owner | pnpm11 / Node26 | N/A: no database | Advisory ranges, exports, engines | Full recursive why/lock walk; live high audit; audit policy; frozen install |
| Git archive loading | Real gzip archive from mocked HTTPS input extracts stripped prefix/config | Malformed archive, response failure, size cap, request timeout, bad redirect; response destroyed/temp cleanup | Developer-selected git template | Public tar8 input async iterable, actual fs in canonical temp | N/A | Node→tar API breaking change; input backpressure | Focused Git loader tests + real archive regression; CLI build/types |
| Cookbook archive loading | Real public tar8 create/extract roundtrip; existing filters honored | Malformed archive and path traversal excluded | Cookbook/kitchen developer input; no external network | Public tar8 input bytes + actual fs | N/A | Async file create compatibility, filter semantics | Focused cookbook/kitchen + extraction tests; CLI build/types |
| WebSocket compatibility | Local ws handshake/ping/pong/close and all owning graph resolves patched version | Buffer-limit behavior/security default not disabled | Local-only peers; no external AI/network | ws8.23 published ESM/CJS; Node26 | N/A | Same-major patch/minor option default | Local public API smoke; Actual jsdom/happy-dom public WebSocket consumer smoke; relevant existing tests |
| Lock determinism | Normal pnpm install produces coherent lock; frozen reinstall no changes | No unrelated dependency drift or audit policy edits | Workspace | Same pnpm/version | N/A | Range-targeted overrides, old selector precedence | Lock diff review/semver check; install/frozen install; audit gates |

Primary advisory and upstream migration links plus all dependency paths are retained externally under /tmp/smrt-5838-evidence. Node26 meets tar8 >=22 and ws >=10. No new UI action or public REST/MCP operation; parity N/A. No containers or external providers.

Regression: the new real archive tests with base production extractors and patched tar8 fail (5/6 cases, exit1); migrated extractors pass all6. Base live high audit fails1; patched graph passes0. Full importer-edge and normalized snapshot equality checks prove original ws paths remain intact despite reverse-query deduplication. Existing audit-policy suppression is unchanged.

Upstream contracts: [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [tar advisory](https://github.com/advisories/GHSA-25mm-r35j-6hgm), [tar8 migration](https://github.com/isaacs/node-tar/blob/v8.0.0/README.md#migration-from-version-7). tar8 requires Node22+ (repository Node26+); no unaffected published7.x backport is available. Both production extractors and both async-file fixture producers are in CLI.
