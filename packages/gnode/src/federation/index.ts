/**
 * Federation utilities for gnode P2P discovery and communication.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */

/**
 * Peer descriptor for gnode federation.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */
export interface GnodePeer {
  url: string;
  name: string;
  discoveredAt: Date;
  lastSeen?: Date;
}

/**
 * Federation configuration contract.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */
export interface FederationConfig {
  enabled: boolean;
  discoverability: 'public' | 'private';
  peers: string[];
  autodiscovery: boolean;
  peerExchange: boolean;
}

/**
 * Placeholder federation coordinator stub.
 *
 * @deprecated Unimplemented 0.1.0 stub quarantined from public releases (#6632). Do not use in builders or agents; use smrt init / smrt cookbook apply / smrt app:create for project bootstrap, and require an approved L3 RFC before implementing federation.
 */
export class Federation {
  /** Returns an empty peer list (unimplemented stub). */
  async discoverPeers(): Promise<GnodePeer[]> {
    // TODO: Implement peer discovery via WebFinger, DNS, etc.
    return [];
  }

  /** Returns an empty peer list (unimplemented stub). */
  async exchangePeers(_peer: GnodePeer): Promise<GnodePeer[]> {
    // TODO: Implement peer exchange protocol
    return [];
  }
}
