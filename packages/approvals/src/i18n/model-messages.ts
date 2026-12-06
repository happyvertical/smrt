/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'approvals.models.ApprovalEvent.label': 'Approval Event',
  'approvals.models.ApprovalEvent.description':
    "One immutable entry in an approval request's history.",
  'approvals.models.ApprovalPolicy.label': 'Approval Policy',
  'approvals.models.ApprovalPolicy.description':
    'Tenant-level tightening of an approval kind. One row per tenant and kind.',
  'approvals.models.ApprovalRequest.label': 'Approval Request',
  'approvals.models.ApprovalRequest.description':
    'A request for approval of one subject revision.',
} as const;
