# Components

* [@happyvertical/smrt-access-relay](/components/smrt-access-relay.md) - Blind relay between a paired phone and a desktop app: matches the two and forwards bytes it cannot read
* [@happyvertical/smrt-ads](/components/smrt-ads.md) - Advertising delivery and tracking models for smrt framework
* [@happyvertical/smrt-affiliates](/components/smrt-affiliates.md) - DEPRECATED compatibility shim over @happyvertical/smrt-sales — re-exports the legacy Partner/Commission/Payout names. See README.md#migration.
* [@happyvertical/smrt-agents](/components/smrt-agents.md) - Agent framework for building autonomous actors in the smrt ecosystem
* [@happyvertical/smrt-analytics](/components/smrt-analytics.md) - Analytics integration models for smrt framework
* [@happyvertical/smrt-android](/components/smrt-android.md) - Packages one smrt application for Android with a local server, paired desktop or hosted HTTPS session
* [@happyvertical/smrt-app-cli](/components/smrt-app-cli.md) - Reusable CLI factory for smrt apps — branded `<name> <resource> <command>` CLI + stdio MCP bridge with decorator-driven resource discovery
* [@happyvertical/smrt-app-mcp](/components/smrt-app-mcp.md) - App-runtime MCP server scaffolding for smrt apps — `createMcpAppServer` plus transport adapters (SvelteKit today) for exposing a smrt app's MCP surface over HTTP.
* [@happyvertical/smrt-app-runtime](/components/smrt-app-runtime.md) - Validated local, self-hosted, and cloud runtime composition for smrt applications
* [@happyvertical/smrt-approvals](/components/smrt-approvals.md) - Approval decision gate for the smrt framework: revision-bound, single-use approvals with quorum, expiry, and an append-only event ledger
* [@happyvertical/smrt-assets-ergot](/components/smrt-assets-ergot.md) - Ergot-backed processing, search, and workflow adapter for smrt assets
* [@happyvertical/smrt-assets-local](/components/smrt-assets-local.md) - Local image metadata and variant processor for smrt assets
* [@happyvertical/smrt-assets](/components/smrt-assets.md) - Asset management system with versioning, metadata, and AI-powered operations for smrt framework
* [@happyvertical/smrt-attention](/components/smrt-attention.md) - Tenant- and recipient-scoped attention projection with shared Svelte components
* [@happyvertical/smrt-bookings](/components/smrt-bookings.md) - Operator-managed service reservations for smrt
* [@happyvertical/smrt-budgets](/components/smrt-budgets.md) - Planned-money budgets for the smrt framework: approval-bound revisions, a deny-by-default spend check, and committed/spent/remaining positions
* [@happyvertical/smrt-bundle-gate](/components/smrt-bundle-gate.md) - Consumer bundle reachability and size regression gate for smrt packages
* [@happyvertical/smrt-chat](/components/smrt-chat.md) - Chat rooms, DMs, threads, and agent conversations for the smrt framework
* [@happyvertical/smrt-cli](/components/smrt-cli.md) - Developer CLI for smrt framework - introspection, testing, and project management
* [@happyvertical/smrt-comments](/components/smrt-comments.md) - Record comments and mention hooks for smrt applications
* [@happyvertical/smrt-commerce](/components/smrt-commerce.md) - Commerce models for the smrt framework - contracts, fulfillments, payments
* [@happyvertical/smrt-config](/components/smrt-config.md) - Centralized configuration management for smrt modules
* [@happyvertical/smrt-connection-ticket](/components/smrt-connection-ticket.md) - Signed, short-lived connection tickets: where a client connects, the endpoint key it must find there, and what it may do
* [@happyvertical/smrt-content](/components/smrt-content.md) - Content processing module for smrt framework - handles documents, web content, and media
* [@happyvertical/smrt-core](/components/smrt-core.md) - Core smrt framework for business objects, persistence, and generated REST, CLI, MCP, and AI interfaces
* [@happyvertical/smrt-desktop](/components/smrt-desktop.md) - Versioned sidecar manifest, the runtime bundler and the assistant-plugin launcher for smrt desktop apps
* [@happyvertical/smrt-dev-mcp](/components/smrt-dev-mcp.md) - Development MCP server for smrt framework knowledge, review context, architecture context, and code generation
* [@happyvertical/smrt-education-ui](/components/smrt-education-ui.md) - Accessible Svelte activity controls, lesson views and authoring previews
* [@happyvertical/smrt-education](/components/smrt-education.md) - Tenant-aware learning catalog models and authorized catalog access for smrt
* [@happyvertical/smrt-events](/components/smrt-events.md) - Hierarchical event management with participant tracking and smrt framework support
* [@happyvertical/smrt-expenses](/components/smrt-expenses.md) - Expense records for the smrt framework - reviewed costs against a cost object, deduplicated receipts, and commitment drawdown
* [@happyvertical/smrt-facts](/components/smrt-facts.md) - Distributed memory and knowledge management with provenance tracking for smrt framework
* [@happyvertical/smrt-features](/components/smrt-features.md) - Code-first feature flags and tenant-aware overrides for the smrt framework
* [@happyvertical/smrt-fields](/components/smrt-fields.md) - Layered field policy store and resolver (defaults, visibility tiers, help text) for smrt objects
* [@happyvertical/smrt-harness](/components/smrt-harness.md) - Principal-bound job orchestration, foreman and worker contracts
* [@happyvertical/smrt-human-resources](/components/smrt-human-resources.md) - HR records for the smrt framework: who works for an organization, as what, and with what standing — employment with dated terms, and qualifications with expiry
* [@happyvertical/smrt-images](/components/smrt-images.md) - Image asset management with AI-powered categorization, search, editing, and metadata extraction for smrt framework
* [@happyvertical/smrt-inference](/components/smrt-inference.md) - Inference alias chains with classified failures, recorded fallback and ladder degradation, consumer-defined fusions, per-user and per-tenant bindings, the InferenceSettingsPanel, hosted provisioning and spend gate, and the smrt doctor --ai binding check, for smrt inference tiers
* [@happyvertical/smrt-ingestion](/components/smrt-ingestion.md) - Durable tenant-scoped intake and evidence foundations
* [@happyvertical/smrt-inventory](/components/smrt-inventory.md) - Multi-location stock tracking for the smrt framework — Sku, InventoryLocation, StockLevel, StockMovement, lot and serial tracking, and stock-mutation and lot services
* [@happyvertical/smrt-ios](/components/smrt-ios.md) - SwiftPM host for standalone, hosted and desktop-paired smrt applications on iOS.
* [@happyvertical/smrt-jobs](/components/smrt-jobs.md) - Background job processing for smrt objects with persistence and scheduling
* [@happyvertical/smrt-languages](/components/smrt-languages.md) - Code-first language strings with config + tenant overrides and AI auto-translation for smrt
* [@happyvertical/smrt-ledgers](/components/smrt-ledgers.md) - Double-entry accounting ledger for the smrt framework
* [@happyvertical/smrt-linux](/components/smrt-linux.md) - Package a standalone smrt application for Linux
* [@happyvertical/smrt-macos](/components/smrt-macos.md) - Package a standalone smrt application for macOS
* [@happyvertical/smrt-manual](/components/smrt-manual.md) - Bundled product manuals for in-app Help and cited assistant answers
* [@happyvertical/smrt-manufacturing](/components/smrt-manufacturing.md) - Bills of materials, cost rollup, and production-order operations for the smrt framework — strictly industry-neutral
* [@happyvertical/smrt-marketing](/components/smrt-marketing.md) - Cross-channel campaign coordination, immutable performance evidence, budget pacing, and reusable Svelte marketing surfaces for smrt
* [@happyvertical/smrt-mcp-apps](/components/smrt-mcp-apps.md) - Framework-neutral browser bridge for portable MCP Apps
* [@happyvertical/smrt-mcp-conformance-fixture](/components/smrt-mcp-conformance-fixture.md) - Workspace package @happyvertical/smrt-mcp-conformance-fixture
* [@happyvertical/smrt-mcp-openai](/components/smrt-mcp-openai.md) - Optional OpenAI navigation and settings for authorized smrt MCP Apps
* [@happyvertical/smrt-messages](/components/smrt-messages.md) - Unified multi-channel messaging with STI-based hierarchies
* [@happyvertical/smrt-mobile-contract](/components/smrt-mobile-contract.md) - smrt mobile wire types and Kotlin/Swift code generation for application manifests.
* [@happyvertical/smrt-mobile](/components/smrt-mobile.md) - Internal shared mobile pairing, media, uploads and platform conformance fixtures.
* [@happyvertical/smrt-personas](/components/smrt-personas.md) - Tenant-owned, context-scoped agent personas and resolution for the smrt framework
* [@happyvertical/smrt-places](/components/smrt-places.md) - Hierarchical place management with geo integration and smrt framework support
* [@happyvertical/smrt-planner](/components/smrt-planner.md) - The smrt planner as a mountable Svelte component with a typed command set and plan snapshot.
* [@happyvertical/smrt-playbooks](/components/smrt-playbooks.md) - Layered playbook registry, app/tenant overrides, and plan resolution for smrt agents
* [@happyvertical/smrt-playground](/components/smrt-playground.md) - Shared playground discovery, runtime, and host components for smrt UI packages
* [@happyvertical/smrt-preferences](/components/smrt-preferences.md) - Tenant defaults and per-user overrides for user-interface preferences (overview layouts, shell layout), validated per registered kind
* [@happyvertical/smrt-product-kit](/components/smrt-product-kit.md) - Reusable smrt product features: durable attention, in-app support, error reporting, analytics, and desktop integration
* [@happyvertical/smrt-products](/components/smrt-products.md) - smrt products module: triple-purpose microservice template for standalone apps, federated modules, and NPM libraries
* [@happyvertical/smrt-profiles](/components/smrt-profiles.md) - Profile management system with relationships, metadata, and reciprocal associations for smrt framework
* [@happyvertical/smrt-projects](/components/smrt-projects.md) - Provider-agnostic project management models (Issues, PRs, Repositories, Projects) for smrt framework
* [@happyvertical/smrt-prompts](/components/smrt-prompts.md) - Typed prompt registry, override resolution, and tenant-aware prompt settings for smrt
* [@happyvertical/smrt-properties](/components/smrt-properties.md) - Digital property and zone management models for smrt framework
* [@happyvertical/smrt-reactions](/components/smrt-reactions.md) - Tenant-scoped reactions and lightweight polls with shared participation enforcement
* [@happyvertical/smrt-reports](/components/smrt-reports.md) - Materialized aggregate report models for smrt
* [@happyvertical/smrt-roadmaps](/components/smrt-roadmaps.md) - Flat per-subject roadmaps: items, groups, blocked-by links, derived readiness, owner sign-off and templates for the smrt framework
* [@happyvertical/smrt-sales](/components/smrt-sales.md) - Modular sales for the smrt framework: agreement execution, CRM, referral intake, neutral commissions, and reusable Svelte surfaces
* [@happyvertical/smrt-scanner](/components/smrt-scanner.md) - High-performance TypeScript scanner using OXC for smrt manifest generation
* [@happyvertical/smrt-secrets](/components/smrt-secrets.md) - Per-tenant secret management with envelope encryption for smrt
* [@happyvertical/smrt-sites](/components/smrt-sites.md) - Site lifecycle management for multi-tenant smrt networks
* [@happyvertical/smrt-social](/components/smrt-social.md) - Social media account management for multi-platform publishing in the smrt ecosystem
* [@happyvertical/smrt-spreadsheets](/components/smrt-spreadsheets.md) - Spreadsheet capabilities for smrt, starting with validated import plans, workbook checks and batch loading through a target adapter
* [@happyvertical/smrt-subscriptions](/components/smrt-subscriptions.md) - Tenant subscriptions, entitlement resolution, usage thresholds, and subscription UI for smrt
* [@happyvertical/smrt-support-contract](/components/smrt-support-contract.md) - Public wire contract, request signing and fetch client for HappyVertical Work's signed product support intake API
* [@happyvertical/smrt-support](/components/smrt-support.md) - AI-first Support Cases: channel-neutral intake, lifecycle, routing, service targets, and service time for the smrt framework
* [@happyvertical/smrt-svelte](/components/smrt-svelte.md) - Svelte 5 components for smrt user management - auth, users, tenants, roles, permissions, groups
* [@happyvertical/smrt-tags](/components/smrt-tags.md) - Reusable tagging system with hierarchies, contexts, and multi-language support for smrt framework
* [@happyvertical/smrt-template-site-static-json](/components/smrt-template-site-static-json.md) - Static community site template with JSON data storage and smrt framework
* [@happyvertical/smrt-template-sveltekit](/components/smrt-template-sveltekit.md) - Minimal SvelteKit project template with smrt framework integration
* [@happyvertical/smrt-tenancy](/components/smrt-tenancy.md) - Production-ready multi-tenancy framework for smrt with automatic tenant isolation and enforcement
* [@happyvertical/smrt-timesheets](/components/smrt-timesheets.md) - Shared time entries for the smrt framework: who worked how long on what, approval and correction, with immutable charge and compensation snapshots
* [@happyvertical/smrt-types](/components/smrt-types.md) - Shared type definitions for the HAVE SDK
* [@happyvertical/smrt-ui](/components/smrt-ui.md) - Domain-agnostic Svelte 5 UI runtime for smrt: primitives, i18n client, theme system, and module UI registry
* [@happyvertical/smrt-users](/components/smrt-users.md) - Multi-tenant user management for the smrt framework - users, tenants, roles, permissions, groups
* [@happyvertical/smrt-vault-relay](/components/smrt-vault-relay.md) - Blind snapshot relay: device-signed, per-account encrypted blob store gated by backup.vault
* [@happyvertical/smrt-video](/components/smrt-video.md) - Video content management for AI-powered video production in the smrt ecosystem
* [@happyvertical/smrt-vitest](/components/smrt-vitest.md) - Vitest plugin for automatic cross-package manifest loading in smrt tests
* [@happyvertical/smrt-voice](/components/smrt-voice.md) - Voice profile management for AI-powered voice synthesis and cloning in the smrt ecosystem
* [@happyvertical/smrt-web](/components/smrt-web.md) - smrt browser client data runtime: typed collection factory wrapping the client-data engine over generated REST clients
* [@happyvertical/smrt-webhooks](/components/smrt-webhooks.md) - Outbound webhook subscriptions, signed delivery, and durable retries
* [@happyvertical/smrt-windows](/components/smrt-windows.md) - Package a standalone smrt application for Windows
* [@happyvertical/smrt-workbench](/components/smrt-workbench.md) - Shared smrt package and project workbench
* [@happyvertical/smrt-workflows](/components/smrt-workflows.md) - Durable workflow runs for smrt: ordered host steps over registered prompts, tracked calls, checkpoints, repair, approval and budgets
* [@happyvertical/smrter](/components/smrter.md) - Periodic introspection, scoped daily logs, and governed model tuning for the smrt framework
