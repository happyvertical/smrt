/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'approvals.fields.ApprovalEvent.requestId.label': 'Request',
  'approvals.fields.ApprovalEvent.requestId.description':
    'The request this entry belongs to.',
  'approvals.fields.ApprovalEvent.type.label': 'Type',
  'approvals.fields.ApprovalEvent.type.description':
    'What happened: created, approved, rejected, changes requested, cancelled, expired or used.',
  'approvals.fields.ApprovalEvent.actorId.label': 'Actor',
  'approvals.fields.ApprovalEvent.actorId.description': 'Who did it.',
  'approvals.fields.ApprovalEvent.actorType.label': 'Actor type',
  'approvals.fields.ApprovalEvent.actorType.description':
    'Whether a person, an assistant or an automated process did it.',
  'approvals.fields.ApprovalEvent.reason.label': 'Reason',
  'approvals.fields.ApprovalEvent.reason.description':
    'The reason given, for example why a request was rejected or cancelled.',
  'approvals.fields.ApprovalEvent.subjectRevisionHash.label':
    'Subject revision fingerprint',
  'approvals.fields.ApprovalEvent.sequence.label': 'Sequence',
  'approvals.fields.ApprovalEvent.voteKey.label': 'Vote key',
  'approvals.fields.ApprovalEvent.occurredAt.label': 'Occurred at',
  'approvals.fields.ApprovalEvent.occurredAt.description': 'When it happened.',
  'approvals.fields.ApprovalEvent.selfApproved.label': 'Self-approved',
  'approvals.fields.ApprovalEvent.selfApproved.description':
    'Whether the person who asked also decided, where that is allowed.',
  'approvals.fields.ApprovalEvent.selfApprovalPermission.label':
    'Self-approval permission',
  'approvals.fields.ApprovalPolicy.kind.label': 'Kind',
  'approvals.fields.ApprovalPolicy.kind.description':
    'The sort of approval these rules apply to.',
  'approvals.fields.ApprovalPolicy.requiredApprovals.label':
    'Required approvals',
  'approvals.fields.ApprovalPolicy.requiredApprovals.description':
    'How many different people must agree. Zero keeps the usual number.',
  'approvals.fields.ApprovalPolicy.ttlMs.label': 'Time to live (milliseconds)',
  'approvals.fields.ApprovalPolicy.ttlMs.description':
    'How long a request stays open, in milliseconds. Zero keeps the usual time.',
  'approvals.fields.ApprovalPolicy.requiredPermission.label':
    'Required permission',
  'approvals.fields.ApprovalPolicy.requiredPermission.description':
    'An extra permission a decider must hold. Leave empty for none.',
  'approvals.fields.ApprovalPolicy.updatedBy.label': 'Updated by',
  'approvals.fields.ApprovalPolicy.updatedBy.description':
    'Who last changed these rules.',
  'approvals.fields.ApprovalRequest.kind.label': 'Kind',
  'approvals.fields.ApprovalRequest.kind.description':
    'What sort of approval this is, such as publishing a post.',
  'approvals.fields.ApprovalRequest.subjectType.label': 'Subject type',
  'approvals.fields.ApprovalRequest.subjectType.description':
    'What kind of thing the request is about.',
  'approvals.fields.ApprovalRequest.subjectId.label': 'Subject',
  'approvals.fields.ApprovalRequest.subjectId.description':
    'Which thing the request is about.',
  'approvals.fields.ApprovalRequest.subjectRevisionHash.label':
    'Subject revision fingerprint',
  'approvals.fields.ApprovalRequest.subjectRevisionHash.description':
    'A fingerprint of the exact version that was put up for approval. If the thing changes, the approval no longer applies.',
  'approvals.fields.ApprovalRequest.requestKey.label': 'Request key',
  'approvals.fields.ApprovalRequest.requestKey.description':
    'The reference the request is filed under, so asking twice does not open it twice.',
  'approvals.fields.ApprovalRequest.requestedBy.label': 'Requested by',
  'approvals.fields.ApprovalRequest.requestedBy.description':
    'Who asked for the approval.',
  'approvals.fields.ApprovalRequest.requestedByType.label': 'Requester type',
  'approvals.fields.ApprovalRequest.requestedByType.description':
    'Whether a person, an assistant or an automated process asked.',
  'approvals.fields.ApprovalRequest.summary.label': 'Summary',
  'approvals.fields.ApprovalRequest.summary.description':
    'A short description of what needs approval.',
  'approvals.fields.ApprovalRequest.status.label': 'Status',
  'approvals.fields.ApprovalRequest.status.description':
    'Where the request stands: waiting, approved, rejected, changes requested, cancelled or expired.',
  'approvals.fields.ApprovalRequest.requiredApprovals.label':
    'Required approvals',
  'approvals.fields.ApprovalRequest.requiredApprovals.description':
    'How many different people must agree.',
  'approvals.fields.ApprovalRequest.approvalCount.label': 'Approval count',
  'approvals.fields.ApprovalRequest.approvalCount.description':
    'How many people have agreed so far.',
  'approvals.fields.ApprovalRequest.requiredPermissions.label':
    'Required permissions',
  'approvals.fields.ApprovalRequest.version.label': 'Version',
  'approvals.fields.ApprovalRequest.expiresAt.label': 'Expires at',
  'approvals.fields.ApprovalRequest.expiresAt.description':
    'The deadline. After it the request can no longer be decided.',
  'approvals.fields.ApprovalRequest.decidedAt.label': 'Decided at',
  'approvals.fields.ApprovalRequest.decidedAt.description':
    'When the request was decided.',
  'approvals.fields.ApprovalRequest.consumedAt.label': 'Used at',
  'approvals.fields.ApprovalRequest.consumedAt.description':
    'When the approval was used to let the action go ahead.',
  'approvals.fields.ApprovalRequest.consumedBy.label': 'Used by',
  'approvals.fields.ApprovalRequest.consumedBy.description':
    'Who used the approval.',
} as const;
