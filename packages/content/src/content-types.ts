import { field } from '@happyvertical/smrt-core';
/**
 * Content subclasses for STI (Single Table Inheritance)
 *
 * These classes inherit from Content and automatically use the shared
 * contents table with _meta_type discriminator.
 */

import { foreignKey, ObjectRegistry, smrt } from '@happyvertical/smrt-core';
import { Content, type ContentOptions } from './content';

/**
 * Article content type
 *
 * Represents editorial content like blog posts, news articles, and written pieces.
 */
@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'update', 'delete'] },
  mcp: false,
  cli: false,
})
export class Article extends Content {
  constructor(options: ContentOptions = {}) {
    super(options);
    // Article-specific initialization can go here
  }
}

/**
 * ContentDocument content type
 *
 * Represents structured documents like PDFs, reports, and technical documentation.
 */
@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'update', 'delete'] },
  mcp: false,
  cli: false,
})
export class ContentDocument extends Content {
  constructor(options: ContentOptions = {}) {
    super(options);
    // ContentDocument-specific initialization can go here
  }
}

export interface MirrorOptions extends ContentOptions {
  feedSourceId?: string | null;
  sourceGuid?: string | null;
  sourceName?: string | null;
  sourceHomepageUrl?: string | null;
  externalUrl?: string | null;
  originalPublishedAt?: Date | string | null;
  dedupeKey?: string | null;
}

function parseOptionalDate(
  value: Date | string | null | undefined,
): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Mirror content type
 *
 * Represents mirrored/cached content from external feed or web sources.
 */
@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'update', 'delete'] },
  mcp: false,
  cli: false,
})
export class Mirror extends Content {
  @field({ labelKey: 'content.schema.Mirror.feedSourceId.label' })
  @foreignKey('ContentFeedSource')
  feedSourceId: string | null = null;
  @field({ labelKey: 'content.schema.Mirror.sourceGuid.label' })
  sourceGuid: string | null = null;
  @field({ labelKey: 'content.schema.Mirror.sourceName.label' })
  sourceName: string | null = null;
  @field({ labelKey: 'content.schema.Mirror.sourceHomepageUrl.label' })
  sourceHomepageUrl: string | null = null;
  @field({ labelKey: 'content.schema.Mirror.externalUrl.label' })
  externalUrl: string | null = null;
  @field({ labelKey: 'content.schema.Mirror.originalPublishedAt.label' })
  originalPublishedAt: Date | null = null;
  @field({ labelKey: 'content.schema.Mirror.dedupeKey.label' })
  dedupeKey: string | null = null;

  constructor(options: MirrorOptions = {}) {
    super(options);
    if (options.feedSourceId !== undefined)
      this.feedSourceId = options.feedSourceId;
    if (options.sourceGuid !== undefined) this.sourceGuid = options.sourceGuid;
    if (options.sourceName !== undefined) this.sourceName = options.sourceName;
    if (options.sourceHomepageUrl !== undefined)
      this.sourceHomepageUrl = options.sourceHomepageUrl;
    if (options.externalUrl !== undefined)
      this.externalUrl = options.externalUrl;
    if (options.originalPublishedAt !== undefined) {
      this.originalPublishedAt = parseOptionalDate(options.originalPublishedAt);
    }
    if (options.dedupeKey !== undefined) this.dedupeKey = options.dedupeKey;
  }

  protected override transformJSON(json: Record<string, unknown>) {
    return {
      ...json,
      feedSourceId: this.feedSourceId,
      sourceGuid: this.sourceGuid,
      sourceName: this.sourceName,
      sourceHomepageUrl: this.sourceHomepageUrl,
      externalUrl: this.externalUrl,
      originalPublishedAt: this.originalPublishedAt?.toISOString() ?? null,
      dedupeKey: this.dedupeKey,
    };
  }
}

/**
 * Map a `Content.type` value (e.g. a contribution's `promotion.targetContentType`)
 * to the qualified STI discriminator of its registered subclass.
 *
 * Unknown types resolve to the base `Content` discriminator so callers always
 * persist a valid `_meta_type`.
 */
export function resolveContentMetaType(
  type: string | null | undefined,
): string {
  const subclass =
    type === 'article'
      ? Article
      : type === 'document'
        ? ContentDocument
        : type === 'mirror'
          ? Mirror
          : Content;
  return (
    ObjectRegistry.getClassByConstructor(subclass)?.qualifiedName ??
    `@happyvertical/smrt-content:${subclass.name}`
  );
}
