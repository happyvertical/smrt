/** Correlation coordinates in a destination product. They confer no authority. */
export interface ExternalProjectRef {
  readonly product: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly projectTypeKey?: string;
}
