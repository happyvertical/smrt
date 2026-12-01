/** Host integration contract for bounded credential delegation. @packageDocumentation */
import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/sql';

/** Explicit ceilings: null is workspace-wide, [] grants no resources. */
export interface CredentialDelegationBounds {
  capabilities: string[];
  resources: Record<string, string[] | null>;
  /** Null only for a host parent/live ceiling; appointments and children require expiry. */
  expiresAt: string | null;
  maxLeaseSeconds: number;
}
/** Authentication result from the host, never an assertion from request JSON. */
export interface CredentialDelegationActor {
  kind: 'human' | 'service';
  tenantId: string;
  userId: string;
  profileId: string;
  credentialId: string | null;
}
/** Host-verified application credential and its durable custody lifecycle. */
export interface CredentialDelegationCredential {
  id: string;
  tenantId: string;
  userId: string;
  profileId: string;
  kind: 'service' | 'owner';
  issuer: boolean;
  state: 'pending' | 'issued' | 'revoked' | 'orphaned';
  custodyPolicyId: string;
  bounds: CredentialDelegationBounds;
}
/** Immutable provenance; execution identity never becomes the approving human. */
export interface CredentialDelegationLineage {
  bindingId: string;
  tenantId: string;
  appointmentId: string;
  appointmentRevision: string;
  parentCredentialId: string;
  childCredentialId: string;
  issuerUserId: string;
  executionCredentialId: string;
  childUserId: string;
  childProfileId: string;
  approvingHumanUserId: string;
  approvingHumanProfileId: string;
  custodyPolicyId: string;
  policyVersion: string;
  boundsDigest: string;
  bounds: CredentialDelegationBounds;
}
/** Atomic host audit callback input. Contains no secret or bearer material. */
export interface CredentialDelegationAuditEvent {
  action: 'appoint' | 'revokeAppointment' | 'bindChild';
  tenantId: string;
  recordId: string;
  actor: CredentialDelegationActor;
  approvingHumanUserId: string;
  approvingHumanProfileId: string;
  reason?: string;
}
/**
 * Trusted construction-time adapter. Every callback uses the supplied executor.
 * resolveCredential MUST lock against all host credential/custody lifecycle
 * writers until commit when lock=true; authentication/authority reads are fresh.
 * Every callback runs in exact-tenant, non-system tenancy with bypass=false;
 * the actual caller permission/principal context and executor remain unchanged.
 * Never construct this adapter from request data or return unverified custody.
 */
export interface CredentialDelegationPolicy {
  version: string;
  resourceDimensions: readonly string[];
  delegableCapabilities: readonly string[];
  authenticate(
    db: DatabaseInterface,
  ): Promise<CredentialDelegationActor | null>;
  isHumanOwner(input: {
    db: DatabaseInterface;
    actor: CredentialDelegationActor;
  }): Promise<boolean>;
  resolveCredential(input: {
    db: DatabaseInterface;
    credentialId: string;
    lock: true;
  }): Promise<CredentialDelegationCredential | null>;
  resolveIssuerBounds(input: {
    db: DatabaseInterface;
    issuer: CredentialDelegationActor;
  }): Promise<CredentialDelegationBounds>;
  validateResources(input: {
    db: DatabaseInterface;
    tenantId: string;
    bounds: CredentialDelegationBounds;
  }): Promise<boolean>;
  authorizeContext(input: {
    db: DatabaseInterface;
    actor: CredentialDelegationActor;
    bounds: CredentialDelegationBounds;
    operation: 'appoint' | 'bindChild' | 'validateBinding' | 'validateIssuer';
  }): Promise<boolean>;
  audit(input: {
    db: DatabaseInterface;
    event: Readonly<CredentialDelegationAuditEvent>;
  }): Promise<void>;
}
/** Bind exactly one initialized caller-owned transaction; never nests one. */
export interface CredentialDelegationServiceOptions extends SmrtClassOptions {
  transaction: 'caller';
  policy: CredentialDelegationPolicy;
}
