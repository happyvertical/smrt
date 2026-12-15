import type { ExternalProjectRef } from '@happyvertical/smrt-types';
import {
  hasFields,
  ID_PATTERN,
  isDurableAttentionId,
  isDurableAttentionSourceId,
  MAX_ID_LENGTH,
  MAX_TOKEN_LENGTH,
  TOKEN_PATTERN,
} from './durable-wire-values.js';

const required = ['product', 'tenantId', 'projectId'] as const;
const optional = ['projectTypeKey'] as const;
const id = {
  type: 'string',
  pattern: ID_PATTERN,
  maxLength: MAX_ID_LENGTH,
} as const;
const token = {
  type: 'string',
  pattern: TOKEN_PATTERN,
  maxLength: MAX_TOKEN_LENGTH,
} as const;

/** Shared closed schema for cross-deployment project correlation. */
export const externalProjectRefSchema = {
  type: 'object',
  properties: {
    product: token,
    tenantId: id,
    projectId: id,
    projectTypeKey: token,
  },
  required: [...required],
  additionalProperties: false,
} as const;

/** Validate and copy a reference. An unknown destination type key is valid. */
export function parseExternalProjectRef(value: unknown): ExternalProjectRef {
  if (
    !hasFields(value, required, optional) ||
    !isDurableAttentionSourceId(value.product) ||
    !isDurableAttentionId(value.tenantId) ||
    !isDurableAttentionId(value.projectId)
  ) {
    throw new TypeError('Invalid external project reference');
  }
  const { product, tenantId, projectId } = value;
  if (!Object.hasOwn(value, 'projectTypeKey')) {
    return { product, tenantId, projectId };
  }
  if (!isDurableAttentionSourceId(value.projectTypeKey)) {
    throw new TypeError('Invalid external project reference');
  }
  return { product, tenantId, projectId, projectTypeKey: value.projectTypeKey };
}
