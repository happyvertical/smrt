# ADR 0007 — Framework and application ownership

Accepted 2026-12-31 in [#6720](https://github.com/happyvertical/smrt/issues/6720).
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
   choices in the app. For example, the mobile shell can bridge SMRT to
   Capacitor. Web and desktop shells adapt the same app to their platforms.
   The optional Svelte `AppShell` is a page layout.
6. **Execution independence.** Local execution and connection to a compatible
   remote SMRT server are separate from the choice of platform. Design each
   platform to support running the whole app locally or using a remote
   server. A product may offer either or both. Run the same domain operations
   with the appropriate caller and permissions. Switching destinations must
   never transfer data, credentials or queued writes implicitly. Support for
   local execution still varies by platform and operation.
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
See [the validation guide](../../agents/validation.md). Reviewers decide
semantic ownership and verify behavior. A static check cannot establish either.

Existing departures remain visible until their owners remove them.

- Tricia owns the whole builder currently in `packages/app-shell`, including
  its worker, versioned definitions, editor and execution of user-defined apps.
  Tricia may expose its own SDK. Keep the generic primitives in SMRT, including
  `SmrtObject`, `SmrtCollection`, `ObjectRegistry`, `registerRuntimeModel`,
  `migrateSmrtSchemas`, recipe declarations and operation interfaces.
- The CLI and desktop packaging still know about that builder. Their owners
  must retire the special cases when the product takes over packaging.
- The SvelteKit starter and CLI still ship a cookbook host, even when
  `smrt.application.json` supplies the initial settings. The template and
  core owners must remove runtime composition and the duplicate model editor.
  Do not publish the proposed `smrt-app-models` package. Keep design-time
  cookbook tooling separate from application execution.

This decision changes the rules for contributions. It does not remove
existing APIs or change deployed apps.
