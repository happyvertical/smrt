/** English captions and sourced help for exposed stock Cookbook models. */
export const modelEnglishMessages = {
  'human_resources.models.Employment.label': 'Employment',
  'human_resources.models.Employment.description':
    "One person's employment with a tenant: the stable record applications and payroll key on. There is one per tenant and profile; a rehire adds an EmploymentTerm to the same row.",
  'human_resources.models.EmploymentChange.label': 'Employment Change',
  'human_resources.models.EmploymentChange.description':
    'Append-only dated change to an employment, attributed to an actor.',
  'human_resources.models.EmploymentTerm.label': 'Employment Term',
  'human_resources.models.EmploymentTerm.description':
    'One continuous period of employment. endedOn is the last day employed (inclusive); null means the term is open. "Employed on a date" is answered from terms, never from Employment.status.',
  'human_resources.models.HeldQualification.label': 'Held Qualification',
  'human_resources.models.HeldQualification.description':
    "A person holds a qualification. employmentId is set when the definition's scope is employment; such a row is revoked when that employment ends.",
  'human_resources.models.HeldQualificationChange.label':
    'Held Qualification Change',
  'human_resources.models.HeldQualificationChange.description':
    'Append-only dated change to a held qualification, attributed to an actor.',
  'human_resources.models.Qualification.label': 'Qualification',
  'human_resources.models.Qualification.description':
    'A qualification definition: a managed list per tenant. Other packages gate work by referencing its id (@happyvertical/smrt-human-resources:Qualification).',
} as const;
