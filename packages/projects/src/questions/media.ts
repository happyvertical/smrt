import type {
  ProjectGovernanceActor,
  ProjectQuestionMedia,
  ProjectQuestionMediaKind,
} from '../project-governance-types.js';

/** What the host knows about one asset. */
export interface ProjectQuestionAsset {
  /** The tenant that owns the asset. Must equal the question's tenant. */
  tenantId: string;
  mimeType: string;
  fileName?: string;
  /** Content revision or hash; a later change refuses the old reference. */
  revision?: string;
}

/**
 * Host lookup of an asset for this tenant and actor. Return null for an asset
 * that does not exist or that the actor may not see.
 */
export type ProjectQuestionAssetResolver = (request: {
  tenantId: string;
  assetId: string;
  actor: ProjectGovernanceActor;
}) => Promise<ProjectQuestionAsset | null>;

const IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);
const MODEL_TYPES = new Set(['model/gltf-binary', 'model/gltf+json']);

/** Images (no SVG) and glTF models. Extensions count only for generic types. */
export function inferProjectQuestionMediaKind(
  mimeType: string,
  fileName = '',
): ProjectQuestionMediaKind | null {
  const mime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (IMAGE_TYPES.has(mime)) return 'image';
  if (MODEL_TYPES.has(mime)) return 'model';
  if (mime && mime !== 'application/octet-stream') return null;
  const extension = fileName.split('.').at(-1)?.toLowerCase() ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(extension)) return 'image';
  if (extension === 'glb' || extension === 'gltf') return 'model';
  return null;
}

/** Resolve one asset to a stored snapshot, or throw. */
export async function resolveProjectQuestionMedia(
  resolver: ProjectQuestionAssetResolver | undefined,
  request: {
    tenantId: string;
    assetId: unknown;
    actor: ProjectGovernanceActor;
    label?: unknown;
  },
): Promise<ProjectQuestionMedia> {
  const assetId =
    typeof request.assetId === 'string' ? request.assetId.trim() : '';
  if (!assetId || assetId.length > 200)
    throw new TypeError('A media reference needs an asset id.');
  if (!resolver)
    throw new TypeError('This host does not support media on questions.');
  const asset = await resolver({
    tenantId: request.tenantId,
    assetId,
    actor: request.actor,
  });
  // One message for missing and foreign assets, so ids cannot be probed.
  if (!asset || asset.tenantId !== request.tenantId)
    throw new TypeError('Referenced media asset was not found.');
  const kind = inferProjectQuestionMediaKind(asset.mimeType, asset.fileName);
  if (!kind) throw new TypeError('Only images and 3D models can be attached.');
  const label =
    typeof request.label === 'string' ? request.label.trim() : undefined;
  return {
    assetId,
    kind,
    mimeType: asset.mimeType || 'application/octet-stream',
    ...(asset.fileName ? { fileName: asset.fileName } : {}),
    ...(label ? { label } : {}),
    ...(asset.revision ? { revision: asset.revision } : {}),
  };
}
