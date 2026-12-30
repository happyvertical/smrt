/** Collection helpers for exact resource grants. @packageDocumentation */
import {
  chunkArray,
  IN_LIST_CHUNK_SIZE,
  SmrtCollection,
} from '@happyvertical/smrt-core';
import { ResourceGrant } from '../models/ResourceGrant.js';

export class ResourceGrantCollection extends SmrtCollection<ResourceGrant> {
  static readonly _itemClass = ResourceGrant;
  async findExact(
    tenantId: string,
    userId: string,
    resourceType: string,
    resourceId: string,
    permission: string,
  ): Promise<ResourceGrant[]> {
    return this.list({
      where: { tenantId, userId, resourceType, resourceId, permission },
    });
  }
  /** {@link findExact} for several resources of one type, read together. */
  async findForResources(
    tenantId: string,
    userId: string,
    resourceType: string,
    resourceIds: readonly string[],
    permission: string,
  ): Promise<ResourceGrant[]> {
    const grants: ResourceGrant[] = [];
    for (const ids of chunkArray(
      [...new Set(resourceIds)],
      IN_LIST_CHUNK_SIZE,
    )) {
      grants.push(
        ...(await this.list({
          where: {
            tenantId,
            userId,
            resourceType,
            'resourceId in': ids,
            permission,
          },
        })),
      );
    }
    return grants;
  }
  async findByIds(grantIds: readonly string[]): Promise<ResourceGrant[]> {
    const grants: ResourceGrant[] = [];
    for (const ids of chunkArray([...new Set(grantIds)], IN_LIST_CHUNK_SIZE)) {
      grants.push(
        ...(await this.list({ where: { 'id in': ids }, limit: ids.length })),
      );
    }
    return grants;
  }
  async findChildren(parentGrantId: string): Promise<ResourceGrant[]> {
    return this.list({ where: { parentGrantId } });
  }
}
