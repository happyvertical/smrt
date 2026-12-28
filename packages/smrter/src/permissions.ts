/**
 * Runtime permission definitions and explicit authorization guards for
 * curated evidence review, Training Studio dataset export, and learning track
 * management (#6564).
 *
 * **Security invariant**: Review authority (`smrter.evidence.review`) NEVER
 * implies export authority (`smrter.evidence.export`), and neither implies
 * track management authority (`smrter.tracks.manage`). Every privileged action
 * checks its exact permission slug via `principal.can(slug)` and verifies
 * tenant alignment when the principal carries a resolved `tenantId`.
 */

import {
  type ReferenceViewer,
  type ScopedReference,
  SmrtError,
} from '@happyvertical/smrt-core';
import {
  type PermissionDefinition,
  registerPermissionDefinitions,
} from '@happyvertical/smrt-users/permission-registry';

/** Permission slug authorizing curated training case review and redaction stamping. */
export const SMRTER_EVIDENCE_REVIEW_PERMISSION = 'smrter.evidence.review';

/** Permission slug authorizing reviewed curated dataset publication and Studio export. */
export const SMRTER_EVIDENCE_EXPORT_PERMISSION = 'smrter.evidence.export';

/** Permission slug authorizing learning track configuration, promotion, and rollback (#6565). */
export const SMRTER_TRACKS_MANAGE_PERMISSION = 'smrter.tracks.manage';

/** Catalog definition for {@link SMRTER_EVIDENCE_REVIEW_PERMISSION}. */
export const SMRTER_EVIDENCE_REVIEW_PERMISSION_DEF: PermissionDefinition = {
  slug: SMRTER_EVIDENCE_REVIEW_PERMISSION,
  category: 'smrter',
  name: 'Review Curated Evidence',
  description:
    'Review, redact, license-stamp, and approve or reject nominated curated training cases',
};

/** Catalog definition for {@link SMRTER_EVIDENCE_EXPORT_PERMISSION}. */
export const SMRTER_EVIDENCE_EXPORT_PERMISSION_DEF: PermissionDefinition = {
  slug: SMRTER_EVIDENCE_EXPORT_PERMISSION,
  category: 'smrter',
  name: 'Export Curated Training Datasets',
  description:
    'Publish and export reviewed curated datasets for Training Studio or qualification runners',
};

/** Catalog definition for {@link SMRTER_TRACKS_MANAGE_PERMISSION}. */
export const SMRTER_TRACKS_MANAGE_PERMISSION_DEF: PermissionDefinition = {
  slug: SMRTER_TRACKS_MANAGE_PERMISSION,
  category: 'smrter',
  name: 'Manage Learning Tracks',
  description:
    'Configure, verify, promote, or roll back governed model tuning tracks',
};

/** All permission catalog definitions contributed by `@happyvertical/smrter`. */
export const SMRTER_PERMISSION_DEFINITIONS: readonly PermissionDefinition[] = [
  SMRTER_EVIDENCE_REVIEW_PERMISSION_DEF,
  SMRTER_EVIDENCE_EXPORT_PERMISSION_DEF,
  SMRTER_TRACKS_MANAGE_PERMISSION_DEF,
];

/**
 * Thrown when an actor lacks a required `smrter.*` permission slug or attempts
 * to act across tenant boundaries.
 */
export class SmrterPermissionDeniedError extends SmrtError {
  /** Required permission slug that was missing or denied. */
  readonly permission: string;

  /** Create a permission-denied error for `permission`. */
  constructor(
    permission: string,
    message?: string,
    details?: Record<string, unknown>,
  ) {
    super(
      message ?? `Missing required permission "${permission}".`,
      'SMRTER_PERMISSION_DENIED',
      'runtime',
      { permission, ...details },
    );
    this.name = 'SmrterPermissionDeniedError';
    this.permission = permission;
  }
}

/**
 * Thrown when a reviewer or exporter lacks live read access to one or more
 * contributing source records backing a curated case or dataset revision.
 */
export class SmrterSourceAccessDeniedError extends SmrtError {
  /** Create a live-source access denial error. */
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'SMRTER_SOURCE_ACCESS_DENIED', 'runtime', details);
    this.name = 'SmrterSourceAccessDeniedError';
  }
}

/**
 * Minimal permissioned actor abstraction compatible with
 * `@happyvertical/smrt-personas`' `DirectivePrincipal`.
 */
export interface SmrterPrincipal {
  /** Stable principal identifier recorded in audit/reviewer metadata. */
  readonly id?: string;
  /** Tenant this principal's permissions were resolved for, if tenant-bound. */
  readonly tenantId?: string | null;
  /** Optional explicit permission list when constructed from a viewer record. */
  readonly permissions?: readonly string[];
  /** Check whether this principal holds the exact `slug`. */
  can(slug: string): boolean;
}

/** Accepted actor representation for gated evidence and export operations. */
export type SmrterActorInput = SmrterPrincipal | ReferenceViewer;

function isSmrterPrincipal(actor: SmrterActorInput): actor is SmrterPrincipal {
  return typeof (actor as SmrterPrincipal)?.can === 'function';
}

/**
 * Construct a {@link SmrterPrincipal} from an explicit set of granted slugs.
 *
 * Checks exact slug membership only — `smrter.evidence.review` never implies
 * `smrter.evidence.export` or `smrter.tracks.manage`.
 */
export function smrterPrincipalFromPermissions(
  permissions: Iterable<string>,
  options: { id?: string; tenantId?: string | null } = {},
): SmrterPrincipal {
  const list = [
    ...new Set([...permissions].map((s) => s.trim()).filter(Boolean)),
  ];
  const granted = new Set(list);
  return {
    ...(options.id !== undefined ? { id: options.id } : {}),
    ...(options.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
    permissions: list,
    can: (slug: string) => granted.has(slug),
  };
}

/** Normalize a {@link SmrterActorInput} into a {@link SmrterPrincipal}. */
export function toSmrterPrincipal(actor: SmrterActorInput): SmrterPrincipal {
  if (!actor || typeof actor !== 'object') {
    throw new SmrterPermissionDeniedError(
      'smrter',
      'A valid principal or viewer is required.',
    );
  }
  if (isSmrterPrincipal(actor)) {
    return actor;
  }
  return smrterPrincipalFromPermissions(actor.permissions ?? [], {
    id: actor.principalId,
    tenantId: actor.tenantId,
  });
}

/**
 * Convert a {@link SmrterActorInput} into a {@link ReferenceViewer} for live
 * `resolveScopedReferencesForViewer()` source checks.
 */
export function toReferenceViewer(
  actor: SmrterActorInput,
  tenantId: string | null,
  projectId?: string,
): ReferenceViewer {
  if (!isSmrterPrincipal(actor)) {
    return {
      tenantId: actor.tenantId,
      principalId: actor.principalId,
      ...((actor.projectId ?? projectId)
        ? { projectId: actor.projectId ?? projectId }
        : {}),
      ...(actor.roomId ? { roomId: actor.roomId } : {}),
      ...(actor.permissions ? { permissions: actor.permissions } : {}),
    };
  }
  const principalId = actor.id?.trim() || 'anonymous-principal';
  return {
    tenantId: actor.tenantId !== undefined ? actor.tenantId : tenantId,
    principalId,
    ...(projectId ? { projectId } : {}),
    ...(actor.permissions ? { permissions: actor.permissions } : {}),
  };
}

/**
 * Assert that `actor` holds `permissionSlug` and (when tenant-bound) matches
 * `expectedTenantId`. Throws {@link SmrterPermissionDeniedError} on failure.
 */
export function assertSmrterPermission(
  actor: SmrterActorInput,
  permissionSlug: string,
  expectedTenantId?: string | null,
): SmrterPrincipal {
  const principal = toSmrterPrincipal(actor);
  if (
    expectedTenantId !== undefined &&
    principal.tenantId !== undefined &&
    principal.tenantId !== expectedTenantId
  ) {
    throw new SmrterPermissionDeniedError(
      permissionSlug,
      `Principal tenant "${String(principal.tenantId)}" does not match target tenant "${String(expectedTenantId)}".`,
      {
        principalId: principal.id ?? null,
        principalTenantId: principal.tenantId,
        expectedTenantId,
      },
    );
  }
  if (!principal.can(permissionSlug)) {
    throw new SmrterPermissionDeniedError(
      permissionSlug,
      `Principal "${principal.id ?? 'unknown'}" lacks required permission "${permissionSlug}".`,
      {
        principalId: principal.id ?? null,
      },
    );
  }
  return principal;
}

const PROJECT_QUESTION_SOURCE_TYPE =
  '@happyvertical/smrt-projects:ProjectQuestion';

/**
 * Build the canonical explicit project-scoped source read permission slug
 * (`project:<projectId>:read`).
 */
export function smrterProjectReadPermission(projectId: string): string {
  return `project:${projectId.trim()}:read`;
}

/**
 * Build an explicit source-scoped read permission slug
 * (`source:<sourceType>[:<sourceId>]:read`).
 */
export function smrterSourceReadPermission(
  sourceType: string,
  sourceId?: string,
): string {
  const cleanType = sourceType.trim();
  const cleanId = sourceId?.trim();
  return cleanId
    ? `source:${cleanType}:${cleanId}:read`
    : `source:${cleanType}:read`;
}

/**
 * Evaluate whether `viewer` holds an explicit matching project or source read
 * permission grant for `reference` when no custom `referenceResolver` is
 * supplied.
 *
 * Fails closed: bare same-tenant membership (`viewer.tenantId === tenantId`),
 * omitted `viewer.permissions`, or operational slugs (`smrter.evidence.review`,
 * `smrter.evidence.export`, `smrter.tracks.manage`) NEVER grant live source
 * access on their own.
 */
export function hasExplicitSmrterSourceReadGrant(
  viewer: ReferenceViewer,
  projectId: string | undefined,
  reference: ScopedReference,
): boolean {
  const perms = viewer.permissions;
  if (!Array.isArray(perms) || perms.length === 0) return false;
  const granted = new Set(perms.map((p) => String(p).trim()).filter(Boolean));
  const cleanProject = (projectId ?? '').trim();
  const cleanType = reference.sourceType.trim();
  const cleanId = reference.sourceId.trim();

  if (
    cleanType &&
    cleanId &&
    granted.has(`source:${cleanType}:${cleanId}:read`)
  ) {
    return true;
  }
  if (
    cleanType &&
    granted.has(`source:${cleanType}:read`) &&
    (!cleanProject || !viewer.projectId || viewer.projectId === cleanProject)
  ) {
    return true;
  }
  if (
    cleanProject &&
    (granted.has(`project:${cleanProject}:read`) ||
      granted.has(`projects:${cleanProject}:read`))
  ) {
    return true;
  }
  if (cleanType === PROJECT_QUESTION_SOURCE_TYPE && cleanProject) {
    if (
      granted.has(`project:${cleanProject}:questions.read`) ||
      granted.has(`project:${cleanProject}:questions.answer`)
    ) {
      return true;
    }
    if (
      viewer.projectId === cleanProject &&
      (granted.has('projects.questions.read') ||
        granted.has('projectquestions.read') ||
        granted.has('projects.questions.answer') ||
        granted.has('projectquestions.answer'))
    ) {
      return true;
    }
  }
  return false;
}

let smrterPermissionsRegistered = false;

/**
 * Register `@happyvertical/smrter`'s permission definitions into the runtime
 * catalog and return an unregister disposer.
 */
export function registerSmrterPermissions(): () => void {
  return registerPermissionDefinitions([...SMRTER_PERMISSION_DEFINITIONS]);
}

/**
 * Ensure `@happyvertical/smrter`'s permission definitions are registered once
 * per process when the package is imported.
 */
export function ensureSmrterPermissionsRegistered(): void {
  if (smrterPermissionsRegistered) {
    return;
  }
  smrterPermissionsRegistered = true;
  registerSmrterPermissions();
}
