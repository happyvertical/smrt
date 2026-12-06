/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'human_resources.fields.Employment.profileId.label': 'Profile',
  'human_resources.fields.Employment.profileId.description':
    'The person who works for you.',
  'human_resources.fields.Employment.userId.label': 'User',
  'human_resources.fields.Employment.employerProfileId.label':
    'Employer profile',
  'human_resources.fields.Employment.employeeNumber.label': 'Employee number',
  'human_resources.fields.Employment.employeeNumber.description':
    'Your own reference for this person, such as a staff number.',
  'human_resources.fields.Employment.workerType.label': 'Worker type',
  'human_resources.fields.Employment.workerType.description':
    'Whether they are an employee, contractor or another kind of worker.',
  'human_resources.fields.Employment.position.label': 'Position or trade',
  'human_resources.fields.Employment.position.description':
    'Their role or trade.',
  'human_resources.fields.Employment.status.label': 'Status',
  'human_resources.fields.Employment.status.description':
    'Whether they currently work for you.',
  'human_resources.fields.EmploymentTerm.employmentId.label': 'Employment',
  'human_resources.fields.EmploymentTerm.employmentId.description':
    'The person this period of work belongs to.',
  'human_resources.fields.EmploymentTerm.startedOn.label': 'Start date',
  'human_resources.fields.EmploymentTerm.startedOn.description':
    'The first day of this period of work.',
  'human_resources.fields.EmploymentTerm.endedOn.label': 'End date',
  'human_resources.fields.EmploymentTerm.endedOn.description':
    'The last day of this period of work. Empty while it continues.',
  'human_resources.fields.EmploymentTerm.endReason.label': 'End reason',
  'human_resources.fields.EmploymentTerm.endReason.description':
    'Why the period of work ended.',
  'human_resources.fields.EmploymentChange.employmentId.label': 'Employment',
  'human_resources.fields.EmploymentChange.kind.label': 'Kind',
  'human_resources.fields.EmploymentChange.effectiveOn.label': 'Effective date',
  'human_resources.fields.EmploymentChange.fromValue.label': 'Previous value',
  'human_resources.fields.EmploymentChange.toValue.label': 'New value',
  'human_resources.fields.EmploymentChange.note.label': 'Note',
  'human_resources.fields.EmploymentChange.actorProfileId.label':
    'Actor profile',
  'human_resources.fields.Qualification.key.label': 'Key',
  'human_resources.fields.Qualification.name.label': 'Name',
  'human_resources.fields.Qualification.name.description':
    'What the qualification is called, such as First aid.',
  'human_resources.fields.Qualification.kind.label': 'Kind',
  'human_resources.fields.Qualification.kind.description':
    'The sort of qualification, such as a certificate or a licence.',
  'human_resources.fields.Qualification.issuingBody.label': 'Issuing body',
  'human_resources.fields.Qualification.issuingBody.description':
    'Who gives it out.',
  'human_resources.fields.Qualification.expires.label': 'Expires',
  'human_resources.fields.Qualification.expires.description':
    'Whether it has to be renewed.',
  'human_resources.fields.Qualification.validityMonths.label':
    'Validity (months)',
  'human_resources.fields.Qualification.validityMonths.description':
    'How many months it lasts once given.',
  'human_resources.fields.Qualification.scope.label': 'Scope',
  'human_resources.fields.Qualification.isActive.label': 'Active',
  'human_resources.fields.HeldQualification.qualificationId.label':
    'Qualification',
  'human_resources.fields.HeldQualification.qualificationId.description':
    'The qualification this person holds.',
  'human_resources.fields.HeldQualification.profileId.label': 'Profile',
  'human_resources.fields.HeldQualification.profileId.description':
    'The person who holds it.',
  'human_resources.fields.HeldQualification.employmentId.label': 'Employment',
  'human_resources.fields.HeldQualification.issuedOn.label': 'Issue date',
  'human_resources.fields.HeldQualification.issuedOn.description':
    'The day it was given.',
  'human_resources.fields.HeldQualification.expiresOn.label': 'Expiry date',
  'human_resources.fields.HeldQualification.expiresOn.description':
    'The day it runs out. Empty if it does not.',
  'human_resources.fields.HeldQualification.certificateNumber.label':
    'Certificate number',
  'human_resources.fields.HeldQualification.certificateNumber.description':
    'The number printed on the certificate.',
  'human_resources.fields.HeldQualification.status.label': 'Status',
  'human_resources.fields.HeldQualification.status.description':
    'Whether it is valid, expired, suspended or revoked.',
  'human_resources.fields.HeldQualification.verifiedByProfileId.label':
    'Verified by',
  'human_resources.fields.HeldQualification.verifiedAt.label': 'Verified at',
  'human_resources.fields.HeldQualification.documentAssetId.label': 'Document',
  'human_resources.fields.HeldQualification.renewalOfId.label': 'Renewal of',
  'human_resources.fields.HeldQualificationChange.heldQualificationId.label':
    'Held qualification',
  'human_resources.fields.HeldQualificationChange.kind.label': 'Kind',
  'human_resources.fields.HeldQualificationChange.effectiveOn.label':
    'Effective date',
  'human_resources.fields.HeldQualificationChange.reason.label': 'Reason',
  'human_resources.fields.HeldQualificationChange.actorProfileId.label':
    'Actor profile',
} as const;
