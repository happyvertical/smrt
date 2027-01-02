# ADR 0007 — Framework and application ownership

Accepted 2026-12-31 in [#6720](https://github.com/happyvertical/smrt/issues/6720).
Shell composition accepted 2027-01-01 in [#6776](https://github.com/happyvertical/smrt/issues/6776).
This decision governs new work, including changes inside existing packages.
It supersedes the live editor extraction in [ADR 0006](0006-extract-cookbook-engine-and-app-models-from-smrt-core.md)
and earlier guidance recommending runtime Cookbook composition.

## Decisions

1. **SMRT is a framework.** Build, version and distribute each product in its
   own repository. A starter illustrates how to use the framework.
2. **SMRT supplies capabilities. Applications own composition and policy.**
   Products select packages, screens, routes, navigation, branding, onboarding,
   permission grants and platform overrides. SMRT supplies reusable primitives
   and enforces permissions and tenant boundaries.
3. **Reuse does not determine ownership.** Products can publish models,
   components, integrations and SDKs for other products. Sharing a capability
   across customers or applications alone never qualifies it for SMRT.
4. **One application per platform shell.** The shell bridges that application's
   identity, permissions, storage and device capabilities to its platform.
   It must not discover or load other applications. A product that manages
   user-defined apps owns the builder, definitions, execution and isolation.
5. **Platform independence.** Share application code and UI across targets.
   A platform adapter supplies available features, such as a file picker.
   Expose unsupported capabilities explicitly. Keep platform-specific product
   choices in the app. The optional Svelte `AppShell` is a page layout.
6. **Execution independence.** Desktop and mobile must support the whole
   application locally, including backend operations and persistence. A
   standalone app can use optional cloud services while retaining its local
   data and execution. Connecting to a compatible remote SMRT server is a
   separate choice. Products choose which modes to offer. Enforce actor and
   tenant permissions in each mode. Never transfer data, credentials or
   queued writes implicitly. The web target normally runs its backend on
   the server. Browser-only execution is optional and places no restriction
   on the framework or the other targets.
7. **Cookbooks end at generation.** Planning, validation and scaffolding
   may use recipes. Generated source owns the application. Removing the
   cookbook and its runtime dependencies must leave the app able to build,
   start and run. Renaming a live cookbook or embedding it in a build does
   not meet this requirement.
8. **Domain packages own business rules.** Inventory protects stock levels.
   Commerce posts sales. A shell can render a declared operation without
   knowing either package or deciding what a sale does.
9. **HappyVertical conventions are optional.** Offer them through examples,
   presets, skills and templates. Other developers can choose their own UI,
   layout, workflows and providers without forking SMRT.
10. **Dependencies point from products to SMRT.** An app may import another
    product's SDK. Framework code must never require a product, its SDK,
    identity, file layout or bespoke build path. Pass application choices
    through public interfaces.

## Platform packages

The six peers below are the sole public owners of platform integration.
Each adapts one application to one target.

| Target | Owner under `@happyvertical/` | Platform guide |
| --- | --- | --- |
| Web | `smrt-web` | [Browser data and transport](../../packages/smrt-web/README.md) |
| Android | `smrt-android` | [Android host and packaging](../../packages/smrt-android/README.md) |
| iOS | `smrt-ios` | [Swift host and native capabilities](../../packages/smrt-ios/README.md) |
| Windows | `smrt-windows` | [Windows target](../../packages/smrt-windows/README.md) |
| macOS | `smrt-macos` | [macOS target](../../packages/smrt-macos/README.md) |
| Linux | `smrt-linux` | [Linux target](../../packages/smrt-linux/README.md) |

Each package owns packaging, installation, updates, launch and lifecycle,
private storage and credential integration, native UI and device capabilities,
and tests on its platform. Keep native shells thin. Add device features when
needed, starting with camera access. The app owns screens, workflows and
overrides. The runtime owns execution and domain packages own business logic.

**Share implementation behind peer platform interfaces.** Applications target
a platform directly. They should not have to select or depend on a particular
host technology. Keep common code in two internal libraries within SMRT.

| Internal library | Direct platform consumers | Shared responsibilities |
| --- | --- | --- |
| `smrt-mobile` | `smrt-android`, `smrt-ios` | Common packaging, bridge contracts, TypeScript client and conformance tests |
| `smrt-desktop` | `smrt-windows`, `smrt-macos`, `smrt-linux` | Bundling, process supervision, window lifecycle and common updater logic |

Keep Kotlin in `smrt-android` and Swift in `smrt-ios`. Keep OS-specific
permissions, signing and installer behavior with the platform that owns them.
Share code when targets have the same needs. A platform can expose a capability
that others lack. Neither internal library is an application target, a public
host or a place for product policy. This is an ownership rule. Existing
distribution and imports change during migration.

Embedded Node, WebViews and Tauri are implementation choices. Do not add
a technology-specific wrapper or competing public host without an explicit
architecture decision. No Capacitor dependency for new shells. Do not create
empty packages or advertise build commands ahead of support.

### Composable shell capabilities

Keep one shell per app. Choose these independently within the combinations
supported by the platform and the installed build.

| Choice | Contract |
| --- | --- |
| UI and trust | Installed code may request explicitly granted device operations. Isolate hosted and paired pages from the trusted UI, its storage, credentials and bridge. |
| Execution | The app may use its own backend, a cloud service, a paired computer or a selection of these. A packaged UI can call cloud services without displaying remote pages. |
| Offline work | A packaged client can retain drafts and queue operations with no backend running. A full standalone app also runs its business logic locally. Neither choice implies replication. |

Use [capability presets](../../packages/smrt-web/agents/shell-capabilities.md)
as configuration defaults inside the app. Keep the supported combinations
explicit for each build. Fail on unsupported requests. A preset cannot
supply authority or change the trust level of a document. A hosted browser
return can restore its own session even when local startup fails. It cannot
authorize native uploads, resume pending work or unlock files.

A workspace represents a tenant on a particular installation. A single-user
installation can [create its local owner](../../packages/app-runtime/README.md#desktop-owner-link)
and use its default tenant with no cloud account or visible selector. Use
the same membership checks when a user joins additional tenants. Changing
the active account, tenant or installation requires fresh authorization and
replacement of the old data owner. Bind durable work to its original app,
installation, principal, tenant and destination. Preserve it separately
from disposable caches across sign-out and upgrades. Resume only after
revalidating the original authority and contract.

SMRT owns the common lifecycle, storage boundaries, retry mechanisms and
optional UI controls. Only the host can validate the active document and
native grants. Only the destination can guarantee one effect per idempotency
key. Products choose which operations can be queued, what conflicts mean
and when to request delivery. Test the supported paths through each host,
including denial, restart, lost acknowledgements and tenant changes.

### Mobile execution modes

Android and iOS must support standalone, hosted and paired desktop execution.
Applications choose which modes to offer. Neither a hosted page nor a page
served by a paired computer inherits standalone device privileges. Both native
hosts must pass the [shared conformance cases](../../packages/smrt-mobile/README.md#mobile-mode-parity).
Platform-specific device features may still differ.

### Removal order

1. Move reusable capabilities into the platform packages and shared libraries.
   Keep the mobile wire contract and its Kotlin and Swift generators independent
   of the native hosts. Move desktop integration to the three desktop targets
   and keep shared Rust and TypeScript in `smrt-desktop`.
2. Remove the old host once the retained capabilities have automated coverage,
   supported packages build independently and in-repository consumers have
   moved. For the [mobile migration](../../agents/mobile-retirement.md), this
   retires both Capacitor packages and the Kotlin Multiplatform app framework.
3. Qualify hardware-dependent behavior on physical devices before claiming
   production support. Track those results separately in
   [#6725](https://github.com/happyvertical/smrt/issues/6725). This work can
   proceed in parallel with package removal.

Remove superseded packages, exports, instructions and checks together.
Update in-repository consumers and test the supported paths. Publish migration
notes with the breaking change. Downstream applications refactor on their
own schedule. Their adoption is never a removal prerequisite. Do not keep
aliases or compatibility wrappers for them.

This replaces the platform ownership in [the KMP decision](../content/adr/0001-kmp-mobile-foundation.md)
and [the Android host decision](0005-standalone-android-host.md). The experimental
Android implementation remains useful evidence for local execution.

## Admission and review

Start with the application or its SDK. For a proposed framework change,
including an extension to an existing package, record the following in the
issue or PR.

- What independent contract requires a framework or domain owner? Why
  would an application module or product SDK be the wrong owner?
- Which existing public interface is closest? Can an unrelated application
  use this without inheriting the original product's choices?
- Which behavior stays in the application? For a shell change, show an
  unrelated app, an unavailable device capability and the supported local
  and remote paths. Verify a denied operation still fails.
- For a generator change, exercise the generated project without the
  cookbook or its runtime packages. Check startup, a real operation and
  reopening saved data. A pre-existing dependency must be identified as
  debt, never used as a precedent.

Reject changes that fail these tests. Follow the
[upstream admission standard](../content/standards.md#12-upstream-package-graduation-standard)
for independent consumer evidence, owners, tests and distribution. A
consumer exemption never waives the ownership decision.

## Enforcement and remaining work

`pnpm check:new-surface` runs locally and in CI. It requires an ownership
rationale for new packages and checks known product dependencies, domain
imports in shared shells and runtime cookbook dependencies in starters.
It also freezes legacy platform packages and references and rejects known
competing shell names, including execution presets published as hosts.
See [the validation guide](../../agents/validation.md). Reviewers decide
semantic ownership and verify behavior. A static check cannot establish either.

Existing departures remain visible until their owners remove them.

- Tricia owns its builder, including the worker, stored definitions, editor,
  and execution. The framework retains `SmrtObject`, `SmrtCollection`,
  `ObjectRegistry`, `registerRuntimeModel`, `migrateSmrtSchemas`, recipe
  declarations, and operation interfaces.
- Cookbook apply and the bundled SvelteKit starter generate application
  source. Existing applications can migrate at their own pace using the
  [source migration guide](../../packages/cli/agents/cookbook-apply.md#move-an-existing-hosted-app-to-source).

Existing applications own their cutover and data migration.
See the [runtime Cookbook migration notes](../content/cookbook-runtime-retirement.md)
for the removed framework APIs and their application-owned replacements.
