/**
 * Federation protocols for gnode discovery and communication.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */

/**
 * WebFinger discovery response shape.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */
export interface WebFingerResponse {
  subject: string;
  links: Array<{
    rel: string;
    type?: string;
    href: string;
  }>;
}

/**
 * Placeholder WebFinger discovery protocol stub.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */
export class WebFingerProtocol {
  /** Returns `null` (unimplemented stub). */
  static async discover(_domain: string): Promise<WebFingerResponse | null> {
    // TODO: Implement WebFinger discovery
    // GET https://example.com/.well-known/gnode
    return null;
  }
}

/**
 * Placeholder peer exchange protocol stub.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */
export class PeerExchangeProtocol {
  /** Returns an empty peer URL list (unimplemented stub). */
  static async exchange(_peerUrl: string): Promise<string[]> {
    // TODO: Implement peer list exchange
    // GET /api/federation/peers
    return [];
  }
}
