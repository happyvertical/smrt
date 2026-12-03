/** Reviewer-only Spanish copy; never translated provider instructions or record data. */
export const interfaceSpanishMessages = {
  'education.handlers.identify_assignment.label': 'Identificar tarea asignada',
  'education.handlers.identify_assignment.description':
    'Busca la lección asignada en un documento escaneado en blanco o completado. Un tutor legal debe resolver las coincidencias dudosas; esta acción no registra trabajos ni aplica calificaciones.',
  'education.handlers.review_submission.label': 'Revisar entrega',
  'education.handlers.review_submission.workbook.description':
    'Revisa las respuestas visibles del intento capturado actual. Las respuestas ilegibles o no compatibles quedan sin evaluar. Solo un tutor legal autorizado puede aplicar la evaluación.',
  'education.handlers.review_submission.standard.description':
    'Sugiere calificaciones y comentarios para este intento capturado. Solo una decisión actual de un tutor legal autorizado puede aplicar una calificación.',
  'education.handlers.review_submission.current_attempt':
    'Intento capturado actual (requiere revisión de un tutor legal).',
  'education.handlers.extract_questions.label': 'Extraer preguntas',
  'education.handlers.extract_questions.description':
    'Revisa las preguntas impresas, los solucionarios y las rúbricas extraídos del documento de origen. Aplicar una extracción aprobada crea o vincula registros de preguntas; no califica ni adjunta trabajos del estudiante.',
  'education.handlers.identify_workbook_photo.label':
    'Identificar foto del cuaderno de trabajo',
  'education.handlers.identify_workbook_photo.description':
    'Identifica trabajos, lecciones, portadas o material de referencia en fotos del cuaderno de trabajo. Confirma las coincidencias dudosas; la clasificación por sí sola no aplica calificaciones ni registra progreso de aprendizaje.',
} as const;
