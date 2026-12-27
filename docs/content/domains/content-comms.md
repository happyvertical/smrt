---
id: content-comms
title: Content, media, chat and communications
sidebar_label: Content & comms
---

# Content, media, chat and communications

> **Readiness**: **`Stable`** (`smrt-content`, `smrt-assets`, `smrt-images`, `smrt-video`, `smrt-voice`, `smrt-messages`, `smrt-chat`, `smrt-social`, `smrt-sites`, `smrt-properties`, `smrt-facts`, `smrt-tags`, `smrt-profiles`, `smrt-ads`, `smrt-analytics`) · **`Preview`** (`smrt-assets-local`, `smrt-assets-ergot`, `smrt-comments`, `smrt-languages`)

Optional, composable packages for publishing, digital assets, video and voice production, chat rooms, multi-channel messaging, identity profiles, knowledge facts, and localization—sharing your application's tenant isolation and agent tools without separate content microservices.

## Problems this domain eliminates

- **Disconnected CMS, DAM, and chat databases**: Content, assets, comments, and messaging share one tenant boundary and `@crossPackageRef` graph.
- **Lost provenance across generated media**: Assets, facts, and documents track lineage, citations, and versions alongside source objects.

## Architecture & key surfaces

### Documents, knowledge facts & taxonomy

- **`@happyvertical/smrt-content` (`Stable`)**: Versioned content, documents, mirrors, thumbnails, and citations.
- **`@happyvertical/smrt-facts` (`Stable`)**: Provenance-linked knowledge facts with confidence scores and evolution tracking.
- **`@happyvertical/smrt-tags` (`Stable`)**: Context-scoped hierarchical tags and aliases.
- **`@happyvertical/smrt-languages` (`Preview`)**: Language strings, overrides, and translation jobs.

### Assets, images, video & voice

- **`@happyvertical/smrt-assets` (`Stable`)**: Provider-neutral asset identity, versions, metadata, and lineage.
- **`@happyvertical/smrt-assets-local` (`Preview`) & `@happyvertical/smrt-assets-ergot` (`Preview`)**: Deterministic local image variants and Ergot processing/sync adapter.
- **`@happyvertical/smrt-images` (`Stable`), `@happyvertical/smrt-video` (`Stable`), `@happyvertical/smrt-voice` (`Stable`)**: Image categorization and editing, video scenes/performers/workflows, and voice profiles/synthesis/cloning/word timing.

### Chat, messaging, comments & social

- **`@happyvertical/smrt-chat` (`Stable`)**: Rooms, direct messages, threads, sessions, and agent conversations.
- **`@happyvertical/smrt-messages` (`Stable`)**: Provider-neutral multi-channel messages and credentials.
- **`@happyvertical/smrt-comments` (`Preview`)**: Record comments and mention notification hooks.
- **`@happyvertical/smrt-social` (`Stable`) & `@happyvertical/smrt-profiles` (`Stable`)**: Social OAuth publishing/scheduling and identity profiles with authentication bindings.

### Sites, digital properties, ads & analytics

- **`@happyvertical/smrt-sites` (`Stable`) & `@happyvertical/smrt-properties` (`Stable`)**: Site lifecycle, agent bindings, and digital property/content/ad-zone hierarchies.
- **`@happyvertical/smrt-ads` (`Stable`) & `@happyvertical/smrt-analytics` (`Stable`)**: Ad variation testing, immutable delivery events, and analytics streams/reports.

## Boundaries & caveats

- None of these packages are mandatory dependencies of `@happyvertical/smrt-core`—compose only what your application uses via `@crossPackageRef`.
- Lower-level transport drivers (email, SMS, filesystem, provider HTTP clients) live in the companion [HappyVertical SDK](https://github.com/happyvertical/sdk).

## Package index

| Package | Status | Role |
| --- | --- | --- |
| [`@happyvertical/smrt-content`](../packages/content.md) | `Stable` | Versioned content, documents, mirrors, citations |
| [`@happyvertical/smrt-assets`](../packages/assets.md) | `Stable` | Asset identity, versions, metadata, lineage |
| [`@happyvertical/smrt-assets-local`](../packages/assets-local.md) | `Preview` | Local image metadata and deterministic variants |
| [`@happyvertical/smrt-assets-ergot`](../packages/assets-ergot.md) | `Preview` | Ergot media search, workflow, and sync adapter |
| [`@happyvertical/smrt-images`](../packages/images.md) | `Stable` | Image categorization, editing, and search |
| [`@happyvertical/smrt-video`](../packages/video.md) | `Stable` | Video production models, scenes, performers |
| [`@happyvertical/smrt-voice`](../packages/voice.md) | `Stable` | Voice profiles, synthesis, cloning, word timing |
| [`@happyvertical/smrt-messages`](../packages/messages.md) | `Stable` | Multi-channel messages and credentials |
| [`@happyvertical/smrt-chat`](../packages/chat.md) | `Stable` | Rooms, DMs, threads, agent conversations |
| [`@happyvertical/smrt-comments`](../packages/comments.md) | `Preview` | Record comments and mention notifications |
| [`@happyvertical/smrt-social`](../packages/social.md) | `Stable` | Social OAuth publishing and scheduling |
| [`@happyvertical/smrt-profiles`](../packages/profiles.md) | `Stable` | Identity profiles and authentication bindings |
| [`@happyvertical/smrt-sites`](../packages/sites.md) | `Stable` | Site lifecycle and agent bindings |
| [`@happyvertical/smrt-properties`](../packages/properties.md) | `Stable` | Digital properties and zone hierarchies |
| [`@happyvertical/smrt-facts`](../packages/facts.md) | `Stable` | Knowledge facts, provenance, confidence |
| [`@happyvertical/smrt-tags`](../packages/tags.md) | `Stable` | Hierarchical tags and aliases |
| [`@happyvertical/smrt-languages`](../packages/languages.md) | `Preview` | Language strings, overrides, translation jobs |
| [`@happyvertical/smrt-ads`](../packages/ads.md) | `Stable` | Ad variation testing and delivery events |
| [`@happyvertical/smrt-analytics`](../packages/analytics.md) | `Stable` | Analytics properties, streams, and reports |
