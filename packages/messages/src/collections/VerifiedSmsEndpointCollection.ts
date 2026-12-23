import { SmrtCollection } from '@happyvertical/smrt-core';
import { VerifiedSmsEndpoint } from '../models/VerifiedSmsEndpoint.js';

/** Internal reader for the owning service. Model writes are service-guarded. */
export class VerifiedSmsEndpointCollection extends SmrtCollection<VerifiedSmsEndpoint> {
  static readonly _itemClass = VerifiedSmsEndpoint;
}
