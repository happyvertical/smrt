import type { ApplicationMessage } from '@happyvertical/smrt-ui/i18n/catalog';
/** Authored Spanish interface messages; host and user text is never translated. */
export const spanishMessages: readonly ApplicationMessage[] = [
  {
    key: 'agents.interface.cron_daily_one',
    locale: 'es',
    template: 'Todos los días a la {hour}:00',
  },
  { key: 'agents.interface.status_failed', locale: 'es', template: 'Fallido' },
  {
    key: 'agents.metadata.agent_dashboard',
    locale: 'es',
    template: 'Panel de agentes',
  },
  {
    key: 'agents.metadata.combined_overview_panel_for_agent_schedules',
    locale: 'es',
    template: 'Panel de resumen de programaciones de agentes',
  },
  {
    key: 'agents.metadata.agent_schedule_list',
    locale: 'es',
    template: 'Lista de programaciones de agentes',
  },
  {
    key: 'agents.metadata.list_of_scheduled_agents',
    locale: 'es',
    template: 'Lista de agentes programados',
  },
  {
    key: 'agents.metadata.agent_schedule_form',
    locale: 'es',
    template: 'Formulario de programación de agentes',
  },
  {
    key: 'agents.metadata.form_for_creating_or_editing_agent_schedules',
    locale: 'es',
    template: 'Formulario para crear o editar programaciones de agentes',
  },
  {
    key: 'agents.metadata.agent_run_history',
    locale: 'es',
    template: 'Historial de ejecuciones de agentes',
  },
  {
    key: 'agents.metadata.history_of_agent_runs',
    locale: 'es',
    template: 'Historial de ejecuciones de agentes',
  },
  {
    key: 'agents.metadata.schedule_status_badge',
    locale: 'es',
    template: 'Insignia de estado de programación',
  },
  {
    key: 'agents.metadata.status_indicator_for_schedule_states',
    locale: 'es',
    template: 'Indicador del estado de las programaciones',
  },
  { key: 'agents.metadata.agents', locale: 'es', template: 'Agentes' },
  {
    key: 'agents.metadata.agent_framework_for_building_autonomous_actors',
    locale: 'es',
    template: 'Marco de agentes para crear actores autónomos',
  },
  {
    key: 'agents.metadata.overview_of_active_schedules_run_health_and_recent_execution_history.',
    locale: 'es',
    template:
      'Resumen de programaciones activas, estado de las ejecuciones e historial reciente.',
  },
  { key: 'agents.metadata.mock', locale: 'es', template: 'Simulación' },
  {
    key: 'agents.metadata.configuration_form_for_a_scheduled_agent_run_with_presets_and_execution_controls.',
    locale: 'es',
    template:
      'Formulario de configuración de una ejecución programada de agente, con preajustes y controles de ejecución.',
  },
  {
    key: 'agents.metadata.execution_history_table_for_recent_schedule_runs_and_failures.',
    locale: 'es',
    template:
      'Tabla del historial de ejecuciones y fallos recientes de programaciones.',
  },
  {
    key: 'agents.interface.saving_dots',
    locale: 'es',
    template: 'Guardando...',
  },
  {
    key: 'agents.dashboard.create_first_schedule',
    locale: 'es',
    template: 'Crear la primera programación',
  },
  {
    key: 'agents.dashboard.new_schedule',
    locale: 'es',
    template: 'Nueva programación',
  },
  {
    key: 'agents.dashboard.no_scheduled_agents',
    locale: 'es',
    template: 'No hay agentes programados',
  },
  {
    key: 'agents.dashboard.recent_runs',
    locale: 'es',
    template: 'Ejecuciones recientes',
  },
  {
    key: 'agents.dashboard.running_now',
    locale: 'es',
    template: 'En ejecución ahora',
  },
  {
    key: 'agents.dashboard.scheduled_agents',
    locale: 'es',
    template: 'Agentes programados',
  },
  {
    key: 'agents.dashboard.success_rate',
    locale: 'es',
    template: 'Tasa de éxito',
  },
  {
    key: 'agents.dashboard.total_runs',
    locale: 'es',
    template: 'Total de ejecuciones',
  },
  {
    key: 'agents.dashboard.total_schedules',
    locale: 'es',
    template: 'Total de programaciones',
  },
  {
    key: 'agents.interface.actions',
    locale: 'es',
    template: 'Acciones',
  },
  {
    key: 'agents.interface.active',
    locale: 'es',
    template: 'Activos',
  },
  {
    key: 'agents.interface.agent',
    locale: 'es',
    template: 'Agente',
  },
  {
    key: 'agents.interface.agents',
    locale: 'es',
    template: 'Agentes',
  },
  {
    key: 'agents.interface.cancel',
    locale: 'es',
    template: 'Cancelar',
  },
  {
    key: 'agents.interface.create_schedule',
    locale: 'es',
    template: 'Crear programación',
  },
  {
    key: 'agents.interface.cron_daily',
    locale: 'es',
    template: 'Todos los días a las {hour}:00',
  },
  {
    key: 'agents.interface.cron_hour',
    locale: 'es',
    template: 'Cada {count} hora',
  },
  {
    key: 'agents.interface.cron_hours',
    locale: 'es',
    template: 'Cada {count} horas',
  },
  {
    key: 'agents.interface.cron_minute',
    locale: 'es',
    template: 'Cada {count} minuto',
  },
  {
    key: 'agents.interface.cron_minutes',
    locale: 'es',
    template: 'Cada {count} minutos',
  },
  {
    key: 'agents.interface.cron_monthly',
    locale: 'es',
    template: 'El día 1 de cada mes a las {hour}:{minute}',
  },
  {
    key: 'agents.interface.cron_weekly',
    locale: 'es',
    template: 'Cada domingo a las {hour}:{minute}',
  },
  {
    key: 'agents.interface.daily_at_2_am',
    locale: 'es',
    template: 'Todos los días a las 2:00',
  },
  {
    key: 'agents.interface.daily_at_midnight',
    locale: 'es',
    template: 'Todos los días a medianoche',
  },
  {
    key: 'agents.interface.disable',
    locale: 'es',
    template: 'Desactivar',
  },
  {
    key: 'agents.interface.duration',
    locale: 'es',
    template: 'Duración',
  },
  {
    key: 'agents.interface.edit_schedule',
    locale: 'es',
    template: 'Editar programación',
  },
  {
    key: 'agents.interface.enable',
    locale: 'es',
    template: 'Activar',
  },
  {
    key: 'agents.interface.error',
    locale: 'es',
    template: 'Error',
  },
  {
    key: 'agents.interface.errors',
    locale: 'es',
    template: 'Errores',
  },
  {
    key: 'agents.interface.every_15_minutes',
    locale: 'es',
    template: 'Cada 15 minutos',
  },
  {
    key: 'agents.interface.every_hour',
    locale: 'es',
    template: 'Cada hora',
  },
  {
    key: 'agents.interface.failed',
    locale: 'es',
    template: 'Fallidos',
  },
  {
    key: 'agents.interface.json_error',
    locale: 'es',
    template: '{label} debe contener JSON válido',
  },
  {
    key: 'agents.interface.method',
    locale: 'es',
    template: 'Método',
  },
  {
    key: 'agents.interface.minutes',
    locale: 'es',
    template: 'minutos',
  },
  {
    key: 'agents.interface.monthly_on_1st',
    locale: 'es',
    template: 'El día 1 de cada mes',
  },
  {
    key: 'agents.interface.number_error',
    locale: 'es',
    template: '{label} debe ser un número',
  },
  {
    key: 'agents.interface.required',
    locale: 'es',
    template: '{label} es obligatorio',
  },
  {
    key: 'agents.interface.running_count',
    locale: 'es',
    template: '({count} en ejecución)',
  },
  {
    key: 'agents.interface.runs',
    locale: 'es',
    template: 'Ejecuciones',
  },
  {
    key: 'agents.interface.save_settings',
    locale: 'es',
    template: 'Guardar ajustes',
  },
  {
    key: 'agents.interface.saving',
    locale: 'es',
    template: 'Guardando…',
  },
  {
    key: 'agents.interface.schedule',
    locale: 'es',
    template: 'Programación',
  },
  {
    key: 'agents.interface.select',
    locale: 'es',
    template: 'Seleccionar…',
  },
  {
    key: 'agents.interface.started',
    locale: 'es',
    template: 'Inicio',
  },
  {
    key: 'agents.interface.status',
    locale: 'es',
    template: 'Estado',
  },
  {
    key: 'agents.interface.status_active',
    locale: 'es',
    template: 'Activo',
  },
  {
    key: 'agents.interface.status_disabled',
    locale: 'es',
    template: 'Desactivado',
  },
  {
    key: 'agents.interface.status_error',
    locale: 'es',
    template: 'Error',
  },
  {
    key: 'agents.interface.status_other',
    locale: 'es',
    template: 'Desconocido',
  },
  {
    key: 'agents.interface.status_paused',
    locale: 'es',
    template: 'En pausa',
  },
  {
    key: 'agents.interface.success',
    locale: 'es',
    template: 'Éxito',
  },
  {
    key: 'agents.interface.timeout_ms',
    locale: 'es',
    template: 'Tiempo límite (ms)',
  },
  {
    key: 'agents.interface.timezone',
    locale: 'es',
    template: 'Zona horaria',
  },
  {
    key: 'agents.interface.update_schedule',
    locale: 'es',
    template: 'Actualizar programación',
  },
  {
    key: 'agents.interface.weekly_on_sunday',
    locale: 'es',
    template: 'Cada domingo',
  },
  {
    key: 'agents.run_history.loading_history',
    locale: 'es',
    template: 'Cargando historial...',
  },
  {
    key: 'agents.run_history.no_run_history',
    locale: 'es',
    template: 'No hay historial de ejecuciones',
  },
  {
    key: 'agents.schedule_form.agent_id',
    locale: 'es',
    template: 'ID del agente (opcional)',
  },
  {
    key: 'agents.schedule_form.agent_id_hint',
    locale: 'es',
    template: 'Dejar vacío para crear una instancia nueva en cada ejecución',
  },
  {
    key: 'agents.schedule_form.agent_id_placeholder',
    locale: 'es',
    template: 'ID de una instancia específica',
  },
  {
    key: 'agents.schedule_form.agent_type',
    locale: 'es',
    template: 'Tipo de agente *',
  },
  {
    key: 'agents.schedule_form.agent_type_placeholder',
    locale: 'es',
    template: 'p. ej., Praeco, Scraper',
  },
  {
    key: 'agents.schedule_form.cron_hint',
    locale: 'es',
    template:
      'Formato cron estándar de 5 campos: minuto hora día del mes mes día de la semana',
  },
  {
    key: 'agents.schedule_form.cron_schedule',
    locale: 'es',
    template: 'Programación cron *',
  },
  {
    key: 'agents.schedule_form.enable_schedule_immediately',
    locale: 'es',
    template: 'Activar la programación inmediatamente',
  },
  {
    key: 'agents.schedule_form.max_concurrent',
    locale: 'es',
    template: 'Máximo de ejecuciones simultáneas',
  },
  {
    key: 'agents.schedule_form.max_concurrent_hint',
    locale: 'es',
    template: 'Máximo de ejecuciones simultáneas (evita solapamientos)',
  },
  {
    key: 'agents.schedule_form.method_hint',
    locale: 'es',
    template: 'Método que se invocará en el agente (predeterminado: run)',
  },
  {
    key: 'agents.schedule_form.method_placeholder',
    locale: 'es',
    template: 'run',
  },
  {
    key: 'agents.schedule_form.select_agent_type',
    locale: 'es',
    template: 'Seleccionar tipo de agente...',
  },
  {
    key: 'agents.schedule_list.last_run',
    locale: 'es',
    template: 'Última ejecución',
  },
  {
    key: 'agents.schedule_list.loading_schedules',
    locale: 'es',
    template: 'Cargando programaciones...',
  },
  {
    key: 'agents.schedule_list.next_run',
    locale: 'es',
    template: 'Próxima ejecución',
  },
  {
    key: 'agents.schedule_list.no_schedules_found',
    locale: 'es',
    template: 'No se encontraron programaciones',
  },
  {
    key: 'agents.schedule_list.run_now',
    locale: 'es',
    template: 'Ejecutar ahora',
  },
  {
    key: 'agents.schedule_list.success_rate',
    locale: 'es',
    template: 'Tasa de éxito',
  },
  {
    key: 'ui.agent_admin_panel.no_panel_hint',
    locale: 'es',
    template:
      'Importe el paquete de administración del agente para registrar sus paneles.',
  },
  {
    key: 'ui.agent_admin_panel.no_panel_message',
    locale: 'es',
    template: 'No hay un panel de administración registrado para',
  },
  {
    key: 'ui.agent_admin_tabs.no_slots',
    locale: 'es',
    template: 'No hay secciones de configuración disponibles para este agente.',
  },
  {
    key: 'ui.agent_admin_tabs.tablist_label',
    locale: 'es',
    template: 'Pestañas de configuración del agente',
  },
  {
    key: 'ui.agent_settings_shell.no_agents_hint',
    locale: 'es',
    template:
      'Los agentes se descubren al hacer coincidir su campo de contexto con el dominio del sitio.',
  },
  {
    key: 'ui.agent_settings_shell.no_agents_message',
    locale: 'es',
    template: 'No hay agentes configurados para este sitio.',
  },
];
