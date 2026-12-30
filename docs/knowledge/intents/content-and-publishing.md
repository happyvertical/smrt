---
type: Capability
title: "Articles, documents, versioned content, reviews, and media attachments"
description: "Reach for smrt-content for articles, documents, content versions, editorial reviews, references, contribution revisions, and owned ContentAsset links."
tags:
  - smrt
  - intent
status: draft
generated:
  by: antigravity/smrt-6629
  at: 2026-12-30T00:00:00Z
stale_after: 2027-03-30T00:00:00Z
audience: internal
evidence_level: source-inspected
package_version: 0.81.0
sources:
  - id: s1
    resource: https://github.com/happyvertical/smrt/blob/4ef80ca31edcb58ee935ccdba37a992e9efd0fe8/packages/content/package.json
    path: packages/content/package.json
    source_revision: 4ef80ca31edcb58ee935ccdba37a992e9efd0fe8
    title: "packages/content/package.json (Content, Article, ContentDocument, ContentVersion, ContentAsset)"
---

# Articles, documents, versioned content, reviews, and media attachments

# Entry point

Use `@happyvertical/smrt-content` (`Content`, `Article`, `ContentDocument`, `Mirror`, `ContentVersion`, `ContentReview`, `ContentReference`, `ContentAsset`; recipe `content.articles`) alongside [smrt-assets](/components/smrt-assets.md) and [smrt-tags](/components/smrt-tags.md).

# Why not hand-roll it

`smrt-content` provides STI content hierarchies (`Content` -> `Article` / `ContentDocument` / `Mirror`), immutable `ContentVersion` snapshots, `ContentReview` workflows, semantic search integration, and noun-specific `ContentAsset` ownership joins.[^s1]

# Component pages

- [smrt-content](/components/smrt-content.md)
- [smrt-assets](/components/smrt-assets.md)
- [smrt-tags](/components/smrt-tags.md)

# Detection signals

- `regex:CREATE TABLE\s+\w*(content_versions|article_revisions)\b`

[^s1]: `packages/content/package.json` at `4ef80ca31e`: packages/content/package.json (Content, Article, ContentDocument, ContentVersion, ContentAsset).
