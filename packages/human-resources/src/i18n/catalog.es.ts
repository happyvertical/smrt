/** Authored Spanish interface messages; preserve named placeholders. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'human_resources.employee_list.caption': 'Personal',
  'human_resources.employee_list.empty': 'No hay personas empleadas',
  'human_resources.employee_list.name': 'Nombre',
  'human_resources.employee_list.employee_number': 'Número de empleado',
  'human_resources.employee_list.position': 'Puesto',
  'human_resources.employee_list.worker_type': 'Tipo de trabajador',
  'human_resources.employee_list.status': 'Estado',
  'human_resources.employee_list.started_on': 'Fecha de inicio',
  'human_resources.employee_list.status_active': 'Activo',
  'human_resources.employee_list.status_on_leave': 'De permiso',
  'human_resources.employee_list.status_ended': 'Finalizado',
  'human_resources.employee_list.last_day': 'Último día {date}',
  'human_resources.employee_list.none': 'Ninguno',
  'human_resources.employee_list.select_aria': 'Abrir empleado: {name}',
  'human_resources.employee_form.employee_number': 'Número de empleado',
  'human_resources.employee_form.employee_number_edit_help':
    'El número de empleado no se puede cambiar.',
  'human_resources.employee_form.worker_type': 'Tipo de trabajador',
  'human_resources.employee_form.worker_type_help':
    'Elige una sugerencia o introduce un valor: palabras en minúsculas unidas con guiones.',
  'human_resources.employee_form.position': 'Puesto',
  'human_resources.employee_form.started_on': 'Fecha de inicio',
  'human_resources.employee_form.effective_on': 'Fecha de efecto',
  'human_resources.employee_form.effective_on_help':
    'El día en que estos cambios entran en vigor.',
  'human_resources.employee_form.login': 'Acceso',
  'human_resources.employee_form.login_help':
    'Opcional. Una persona que usa un dispositivo compartido puede no tener acceso propio.',
  'human_resources.employee_form.login_none': 'Sin acceso',
  'human_resources.employee_form.login_current': 'Acceso actual ({id})',
  'human_resources.employee_form.submit_hire': 'Contratar empleado',
  'human_resources.employee_form.submit_edit': 'Guardar cambios',
  'human_resources.employee_form.saving': 'Guardando...',
  'human_resources.employee_form.cancel': 'Cancelar',
  'human_resources.employee_form.error_employee_number':
    'Introduce un número de empleado.',
  'human_resources.employee_form.error_worker_type':
    'Introduce un tipo de trabajador con palabras en minúsculas unidas con guiones.',
  'human_resources.employee_form.error_started_on':
    'Introduce una fecha de inicio.',
  'human_resources.employee_form.error_effective_on':
    'Introduce una fecha de efecto.',
  'human_resources.person_qualifications.empty': 'No hay cualificaciones',
  'human_resources.person_qualifications.select_aria':
    'Abrir cualificación: {name}',
  'human_resources.person_qualifications.certificate':
    'Certificado {certificateNumber}',
  'human_resources.person_qualifications.issued_on': 'Emitido el {date}',
  'human_resources.person_qualifications.expires_on': 'Caduca el {date}',
  'human_resources.person_qualifications.no_expiry': 'No caduca',
  'human_resources.person_qualifications.state_valid': 'Válido',
  'human_resources.person_qualifications.state_expiring_soon':
    'Próximo a caducar',
  'human_resources.person_qualifications.state_expired': 'Caducado',
  'human_resources.person_qualifications.state_suspended': 'Suspendido',
  'human_resources.person_qualifications.state_revoked': 'Revocado',
  'human_resources.person_qualifications.state_not_yet_issued':
    'Aún no emitido',
  'human_resources.person_qualifications.kind_ticket': 'Carné',
  'human_resources.person_qualifications.kind_certification': 'Certificación',
  'human_resources.person_qualifications.kind_authorization': 'Autorización',
  'human_resources.person_qualifications.kind_training': 'Formación',
  'human_resources.person_qualifications.kind_restriction': 'Restricción',
  'human_resources.expiring_qualifications_list.empty':
    'No hay cualificaciones próximas a caducar',
  'human_resources.expiring_qualifications_list.select_aria':
    'Abrir cualificación: {qualification} de {name}',
  'human_resources.expiring_qualifications_list.expires_on': 'Caduca el {date}',
  'human_resources.expiry.today': 'Hoy',
  'human_resources.expiry.in_one_day': 'Dentro de 1 día',
  'human_resources.expiry.in_days': 'Dentro de {days} días',
  'human_resources.expiry.one_day_ago': 'Hace 1 día',
  'human_resources.expiry.days_ago': 'Hace {days} días',
  'human_resources.metadata.human_resources_ui_slots.employee_list.label':
    'Lista de personal',
  'human_resources.metadata.human_resources_ui_slots.employee_list.description':
    'Tabla de personal con puesto, tipo de trabajador, estado y fecha de inicio',
  'human_resources.metadata.human_resources_ui_slots.employee_form.label':
    'Formulario de empleado',
  'human_resources.metadata.human_resources_ui_slots.employee_form.description':
    'Formulario de contratación o edición de los campos laborales gestionados por el entorno',
  'human_resources.metadata.human_resources_ui_slots.person_qualifications.label':
    'Cualificaciones personales',
  'human_resources.metadata.human_resources_ui_slots.person_qualifications.description':
    'Las cualificaciones de una persona y su estado de caducidad',
  'human_resources.metadata.human_resources_ui_slots.expiring_qualifications_list.label':
    'Lista de cualificaciones próximas a caducar',
  'human_resources.metadata.human_resources_ui_slots.expiring_qualifications_list.description':
    'Cualificaciones de distintas personas próximas a caducar, ordenadas por fecha',
  'human_resources.metadata.human_resources_module_meta.displayname':
    'Recursos humanos',
  'human_resources.metadata.human_resources_module_meta.description':
    'Registros laborales con períodos fechados y cualificaciones con caducidad',
  'human_resources.recipes.human_resources.people.label': 'Personal',
  'human_resources.recipes.human_resources.people.summary':
    'Registra quién trabaja para ti y en qué puesto. Solo las personas pueden verlo; los agentes no pueden leerlo.',
  'human_resources.recipes.human_resources.people.section.label': 'Equipo',
  'human_resources.recipes.human_resources.people.section.description':
    'Las personas que trabajan para ti.',
  'human_resources.recipes.human_resources.people.nav.employment.label':
    'Personal',
  'human_resources.recipes.human_resources.people.nav.employment.description':
    'Todas las personas que trabajan para ti, con su puesto y estado.',
  'human_resources.recipes.human_resources.people.nav.employment.noun':
    'empleado',
  'human_resources.recipes.human_resources.people.options.employment.fields.profileid.label':
    'Persona',
  'human_resources.recipes.human_resources.people.options.employmentterm.fields.employmentid.label':
    'Persona',
  'human_resources.recipes.human_resources.people.options.employmentterm.fields.startedon.label':
    'Primer día',
  'human_resources.recipes.human_resources.people.options.employmentterm.fields.endedon.label':
    'Último día',
  'human_resources.recipes.human_resources.qualifications.label':
    'Cualificaciones',
  'human_resources.recipes.human_resources.qualifications.summary':
    'Lleva el control de los certificados y la formación del personal, y de cuándo caducan. Solo las personas pueden verlo; los agentes no pueden leerlo.',
  'human_resources.recipes.human_resources.qualifications.section.label':
    'Equipo',
  'human_resources.recipes.human_resources.qualifications.section.description':
    'Las personas que trabajan para ti.',
  'human_resources.recipes.human_resources.qualifications.nav.qualification.label':
    'Cualificaciones',
  'human_resources.recipes.human_resources.qualifications.nav.qualification.description':
    'Los certificados, permisos y formación que puede tener tu personal.',
  'human_resources.recipes.human_resources.qualifications.nav.qualification.noun':
    'cualificación',
  'human_resources.recipes.human_resources.qualifications.nav.heldqualification.label':
    'Cualificaciones obtenidas',
  'human_resources.recipes.human_resources.qualifications.nav.heldqualification.description':
    'Quién tiene cada cualificación y cuándo caduca.',
  'human_resources.recipes.human_resources.qualifications.nav.heldqualification.noun':
    'cualificación obtenida',
  'human_resources.recipes.human_resources.qualifications.options.heldqualification.fields.qualificationid.label':
    'Cualificación',
  'human_resources.recipes.human_resources.qualifications.options.heldqualification.fields.profileid.label':
    'Persona',
};
