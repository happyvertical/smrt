/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'human_resources.models.Employment.label': 'Relación laboral',
  'human_resources.models.Employment.description':
    'La relación laboral de una persona con una organización: el registro estable que utilizan las aplicaciones y la nómina. Hay uno por organización y perfil; una reincorporación añade un EmploymentTerm a la misma fila.',
  'human_resources.models.EmploymentChange.label': 'Cambio de relación laboral',
  'human_resources.models.EmploymentChange.description':
    'Cambio fechado de una relación laboral, de solo adición y atribuido a un responsable.',
  'human_resources.models.EmploymentTerm.label': 'Período de empleo',
  'human_resources.models.EmploymentTerm.description':
    'Un período continuo de empleo. endedOn es el último día trabajado (inclusive); null significa que el período sigue abierto. La condición de empleado en una fecha se determina a partir de los períodos, nunca de Employment.status.',
  'human_resources.models.HeldQualification.label': 'Cualificación obtenida',
  'human_resources.models.HeldQualification.description':
    'Una persona posee una cualificación. employmentId se establece cuando el ámbito de la definición es employment; dicha fila se revoca al terminar esa relación laboral.',
  'human_resources.models.HeldQualificationChange.label':
    'Cambio de cualificación obtenida',
  'human_resources.models.HeldQualificationChange.description':
    'Cambio fechado de una cualificación obtenida, de solo adición y atribuido a un responsable.',
  'human_resources.models.Qualification.label': 'Cualificación',
  'human_resources.models.Qualification.description':
    'Una definición de cualificación: una lista gestionada por organización. Otros paquetes condicionan el trabajo mediante una referencia a su id (@happyvertical/smrt-human-resources:Qualification).',
} as const;
