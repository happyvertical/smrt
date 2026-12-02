/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'timesheets.models.AttendanceBreak.label': 'Descanso de jornada',
  'timesheets.models.AttendanceBreak.description':
    'Un descanso remunerado o no remunerado dentro de un marcaje de asistencia.',
  'timesheets.models.AttendanceCorrection.label': 'Corrección de asistencia',
  'timesheets.models.AttendanceCorrection.description':
    'Un cambio de solo adición en asistencia cerrada: quién cambió el tiempo de quién, por qué, y los valores anteriores y posteriores en JSON (null para el valor anterior de una adición o el posterior de una eliminación).',
  'timesheets.models.AttendancePunch.label': 'Marcaje de asistencia',
  'timesheets.models.AttendancePunch.description':
    'Un intervalo de asistencia limitado a una organización, independiente del trabajo facturable.',
  'timesheets.models.AttendanceReplay.label': 'Repetición de marcaje',
  'timesheets.models.AttendanceReplay.description':
    'Resultado persistente de una pulsación sin conexión; nunca se expone mediante operaciones generadas.',
  'timesheets.models.AttendanceSegment.label': 'Segmento de jornada',
  'timesheets.models.AttendanceSegment.description':
    'Una unidad de trabajo en curso dentro de un marcaje de asistencia: una referencia de trabajo más una segunda referencia opcional (tarea) como columnas consultables, para poder indexarlas y unirlas al calcular costes.',
  'timesheets.models.PeriodTimecard.label': 'Parte de horas del período',
  'timesheets.models.PeriodTimecard.description':
    'Una instantánea del período de una persona, inmutable al confirmarse y expresada en segundos enteros.',
  'timesheets.models.ServiceChargeSnapshot.label':
    'Instantánea de cargo de servicio',
  'timesheets.models.ServiceChargeSnapshot.description':
    'Instantánea inmutable del cargo al cliente por una entrada de tiempo aprobada. El dinero se expresa en unidades menores enteras, conforme a smrt-commerce (#2401).',
  'timesheets.models.ServiceCompensationSnapshot.label':
    'Instantánea de remuneración de servicio',
  'timesheets.models.ServiceCompensationSnapshot.description':
    'Instantánea inmutable de remuneración al proveedor por una entrada de tiempo aprobada, separada del cargo al cliente para que el margen sea cargo menos remuneración.',
  'timesheets.models.ServiceTimeEntry.label': 'Registro de tiempo de servicio',
  'timesheets.models.ServiceTimeEntry.description':
    'Una persona o agente trabajó este tiempo en este objeto, y alguien lo aprobó.',
  'timesheets.models.TimecardAdjustment.label': 'Ajuste de parte de horas',
  'timesheets.models.TimecardAdjustment.description':
    'Segundos con signo atribuidos y de solo adición; el parte base confirmado nunca cambia.',
  'timesheets.models.TimecardReopening.label': 'Reapertura de parte de horas',
  'timesheets.models.TimecardReopening.description':
    'Fila de auditoría de solo adición para la reapertura de un parte presentado o confirmado: quién reabrió el período de quién, por qué, y los totales que tenía entonces (base, ajustes y total efectivo, en segundos enteros).',
} as const;
