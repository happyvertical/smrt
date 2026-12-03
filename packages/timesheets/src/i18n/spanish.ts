/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'timesheets.time_entry_card.hourly_rate': '@ {rate}/h',
  'timesheets.time_summary.entry': 'registro',
  'timesheets.time_summary.entries': 'registros',
  'timesheets.time_summary.approved': 'Aprobado',
  'timesheets.defaults.no_time_entries': 'No hay registros de tiempo',
  'timesheets.status.corrected': 'Corregido',
  'timesheets.status.draft': 'Borrador',
  'timesheets.status.approved': 'Aprobado',
  'timesheets.status.rejected': 'Rechazado',
  'timesheets.status.submitted': 'Enviado',
  'projects.time_entry_card.mileage': '+ {mileage} km de desplazamiento',
  'projects.time_entry_card.select_entry':
    'Seleccionar registro de tiempo de {description}',
  'projects.time_entry_list.select_all': 'Seleccionar todo',
  'projects.time_entry_list.selection_count':
    '{selected} de {total} seleccionados',
  'projects.time_entry_list.select_all_aria':
    'Seleccionar todos los registros de tiempo',
  'projects.time_entry_list.select_entry_aria':
    'Seleccionar registro: {description}',
  'projects.time_summary.total_hours': 'Horas totales',
  'projects.time_summary.total_value': 'Valor total',
  'projects.time_summary.pending_approval': 'Pendiente de aprobación',
  'timesheets.approval_queue.empty': 'No hay registros de tiempo',
  'timesheets.approval_queue.reason_placeholder': 'Motivo de rechazo',
  'timesheets.approval_queue.reason_aria':
    'Motivo de rechazo de: {description}',
  'timesheets.approval_queue.confirm_reject': 'Confirmar rechazo',
  'timesheets.approval_queue.confirm_reject_aria':
    'Confirmar rechazo de: {description}',
  'timesheets.approval_queue.cancel': 'Cancelar',
  'timesheets.approval_queue.cancel_aria': 'Cancelar rechazo de: {description}',
  'timesheets.approval_queue.approve': 'Aprobar',
  'timesheets.approval_queue.approve_aria':
    'Aprobar registro de tiempo: {description}',
  'timesheets.approval_queue.reject': 'Rechazar',
  'timesheets.approval_queue.reject_aria':
    'Rechazar registro de tiempo: {description}',
  'timesheets.metadata.time_entry_card': 'Tarjeta de registro de tiempo',
  'timesheets.metadata.card_component_for_displaying_time_entries':
    'Tarjeta para mostrar registros de tiempo',
  'timesheets.metadata.time_entry_list': 'Lista de registros de tiempo',
  'timesheets.metadata.list_of_time_entries_with_optional_selection':
    'Lista de registros de tiempo con selección opcional',
  'timesheets.metadata.time_summary': 'Resumen de tiempo',
  'timesheets.metadata.summary_statistics_for_time_entries':
    'Estadísticas resumidas de registros de tiempo',
  'timesheets.metadata.duration_display': 'Visualización de duración',
  'timesheets.metadata.formats_hours_for_display_in_decimal_or_hh_mm_format':
    'Formato de horas en decimal o HH:MM',
  'timesheets.metadata.time_entry_approval_queue':
    'Cola de aprobación de registros de tiempo',
  'timesheets.metadata.review_list_with_approve_and_reject_with_reason_actions':
    'Lista de revisión con acciones de aprobación y rechazo con motivo',
  'timesheets.metadata.timesheets': 'Partes de horas',
  'timesheets.metadata.shared_time_entries_with_approval_correction_and_immutable_commercial_snapshots':
    'Registros de tiempo compartidos con aprobación, corrección e instantáneas comerciales inmutables',
  'timesheets.recipes.time_entries': 'Registros de tiempo',
  'timesheets.recipes.record_who_worked_how_long_on_what_for_approval':
    'Registre quién trabajó, cuánto tiempo y en qué, para su aprobación.',
  'timesheets.recipes.work': 'Trabajo',
  'timesheets.recipes.time_and_costs_the_work_behind_each_job':
    'Tiempo y costes: el trabajo de cada encargo.',
  'timesheets.recipes.hours_worked_by_person_and_by_job_from_draft_to_approved':
    'Horas trabajadas por persona y trabajo, desde el borrador hasta la aprobación.',
  'timesheets.recipes.person': 'Persona',
  'timesheets.recipes.what_the_time_was_spent_on_in_a_few_words':
    'En qué se empleó el tiempo, en pocas palabras.',
  'timesheets.recipes.started': 'Inicio',
  'timesheets.recipes.ended': 'Fin',
  'timesheets.recipes.duration_seconds': 'Duración (segundos)',
  'timesheets.recipes.whole_seconds_3600_is_one_hour':
    'Segundos enteros: 3600 equivale a una hora.',
  'timesheets.recipes.work_reference': 'Referencia del trabajo',
  'timesheets.recipes.the_job_project_or_case_this_time_belongs_to':
    'El trabajo, proyecto o caso al que corresponde este tiempo.',
  'timesheets.summary.entries_one': '{count} registro',
  'timesheets.summary.entries_other': '{count} registros',
};
