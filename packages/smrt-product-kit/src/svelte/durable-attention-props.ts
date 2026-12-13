/** Host-localized labels and disclosures for the consent screen. */
export interface DurableAttentionConsentLabels {
  heading: string;
  client: string;
  company: string;
  /** Describe the read-only access to pending Attention items. */
  readOnlyPurpose: string;
  /** Explain that ordinary sign-out and company switching leave access in place. */
  survivesLogoutAndCompanySwitch: string;
  /** Describe the fixed, non-renewing lifetime based on the server's seconds. */
  duration: (expiresInSeconds: number) => string;
  cancel: string;
  approve: string;
}

export interface DurableAttentionConsentProps {
  /** The trusted producer's prepared consent view for this request. */
  consent: {
    clientName: string;
    companyName: string;
    expiresInSeconds: number;
    ticket: string;
  };
  labels: DurableAttentionConsentLabels;
}

/** Host-localized labels for account connection management. */
export interface DurableAttentionConnectionsLabels {
  heading: string;
  empty: string;
  unavailableCompany: string;
  created: string;
  expires: string;
  revoked: string;
  formatDate: (iso: string) => string;
  revoke: (companyName: string) => string;
}

export interface DurableAttentionConnectionsProps {
  /** Display name of the client pinned in the host's producer configuration. */
  clientName: string;
  /** Rows from the producer for the verified account across companies. */
  connections: readonly {
    id: string;
    companyName: string | null;
    createdAt: string | null;
    expiresAt: string;
    revokedAt: string | null;
  }[];
  labels: DurableAttentionConnectionsLabels;
}
