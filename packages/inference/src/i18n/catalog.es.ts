import type { ApplicationMessage } from '@happyvertical/smrt-ui/i18n/catalog';
/** Authored Spanish interface messages; host and user text is never translated. */
export const spanishMessages: readonly ApplicationMessage[] = [
  {
    key: 'inference.interface.source_registry',
    locale: 'es',
    template: 'Registro',
  },
  {
    key: 'inference.interface.source_config',
    locale: 'es',
    template: 'Configuración',
  },
  {
    key: 'inference.interface.source_app',
    locale: 'es',
    template: 'Aplicación',
  },
  {
    key: 'inference.interface.tier_cheap',
    locale: 'es',
    template: 'económico',
  },
  { key: 'inference.interface.tier_good', locale: 'es', template: 'bueno' },
  {
    key: 'inference.interface.tier_great',
    locale: 'es',
    template: 'excelente',
  },
  { key: 'inference.interface.tier_best', locale: 'es', template: 'óptimo' },
  {
    key: 'inference.interface.target_default',
    locale: 'es',
    template: 'Igual que el valor predeterminado (cliente configurado)',
  },
  {
    key: 'inference.interface.target_fusion',
    locale: 'es',
    template: 'Fusión {name}',
  },
  {
    key: 'inference.interface.target_alias',
    locale: 'es',
    template: 'Alias {name}',
  },
  {
    key: 'inference.interface.target_candidate_one',
    locale: 'es',
    template: '{count} candidato en línea',
  },
  {
    key: 'inference.interface.target_candidate_other',
    locale: 'es',
    template: '{count} candidatos en línea',
  },
  {
    key: 'inference.interface.a_chat_message_in_this_app_can_then_run_commands_and_change_files_on_this_computer_including_this_app_s_own_data_without_asking_you_first',
    locale: 'es',
    template:
      'Un mensaje de chat de esta aplicación podrá ejecutar comandos y modificar archivos de este equipo, incluidos los datos de la propia aplicación, sin pedirle permiso antes.',
  },
  {
    key: 'inference.interface.a_fusion_is_a_json_object',
    locale: 'es',
    template: 'Una fusión es un objeto JSON.',
  },
  {
    key: 'inference.interface.add',
    locale: 'es',
    template: 'Añadir',
  },
  {
    key: 'inference.interface.add_candidate',
    locale: 'es',
    template: 'Añadir candidato',
  },
  {
    key: 'inference.interface.add_key',
    locale: 'es',
    template: 'Añadir clave',
  },
  {
    key: 'inference.interface.advanced',
    locale: 'es',
    template: 'Avanzado',
  },
  {
    key: 'inference.interface.alias',
    locale: 'es',
    template: 'Alias',
  },
  {
    key: 'inference.interface.aliases',
    locale: 'es',
    template: 'Alias',
  },
  {
    key: 'inference.interface.api_key',
    locale: 'es',
    template: 'Clave de API:',
  },
  {
    key: 'inference.interface.app',
    locale: 'es',
    template: 'Aplicación',
  },
  {
    key: 'inference.interface.app_setting',
    locale: 'es',
    template: 'Ajuste de la aplicación',
  },
  {
    key: 'inference.interface.app_wide_setting_tenants_cannot_change_it',
    locale: 'es',
    template:
      'Ajuste para toda la aplicación; los inquilinos no pueden cambiarlo.',
  },
  {
    key: 'inference.interface.applies_to_chat_in_this_app_deleted_records_cannot_be_restored_requests_from_outside_this_app_and_permanent_purges_always_need_owner_approval',
    locale: 'es',
    template:
      'Se aplica al chat de esta aplicación. Los registros eliminados no se pueden restaurar. Las solicitudes externas y las eliminaciones definitivas siempre requieren la aprobación del propietario.',
  },
  {
    key: 'inference.interface.ask_before_deleting_or_removing',
    locale: 'es',
    template: 'Preguntar antes de borrar o eliminar',
  },
  {
    key: 'inference.interface.assistant',
    locale: 'es',
    template: 'Asistente',
  },
  {
    key: 'inference.interface.auto_resolves_to',
    locale: 'es',
    template: 'auto se resuelve como',
  },
  {
    key: 'inference.interface.base_url',
    locale: 'es',
    template: 'URL base',
  },
  {
    key: 'inference.interface.bring_your_own_key',
    locale: 'es',
    template: 'Usar su propia clave',
  },
  {
    key: 'inference.interface.calls',
    locale: 'es',
    template: 'Llamadas',
  },
  {
    key: 'inference.interface.choose_a_fusion',
    locale: 'es',
    template: 'Elegir una fusión',
  },
  {
    key: 'inference.interface.choose_a_provider',
    locale: 'es',
    template: 'Elegir un proveedor',
  },
  {
    key: 'inference.interface.choose_an_alias',
    locale: 'es',
    template: 'Elegir un alias',
  },
  {
    key: 'inference.interface.config',
    locale: 'es',
    template: 'Configuración',
  },
  {
    key: 'inference.interface.configured_provider',
    locale: 'es',
    template: 'Proveedor configurado',
  },
  {
    key: 'inference.interface.connected',
    locale: 'es',
    template: 'Conectado',
  },
  {
    key: 'inference.interface.default',
    locale: 'es',
    template: 'Predeterminado',
  },
  {
    key: 'inference.interface.default_tier',
    locale: 'es',
    template: 'nivel predeterminado',
  },
  {
    key: 'inference.interface.env_transcripts',
    locale: 'es',
    template:
      'SMRT_INFERENCE_TRANSCRIPTS establece las transcripciones como {state} y tiene prioridad sobre este ajuste.',
  },
  {
    key: 'inference.interface.est_cost',
    locale: 'es',
    template: 'Coste estimado',
  },
  {
    key: 'inference.interface.evaluations',
    locale: 'es',
    template: 'Evaluaciones',
  },
  {
    key: 'inference.interface.failed',
    locale: 'es',
    template: 'Fallidos',
  },
  {
    key: 'inference.interface.find_local_models',
    locale: 'es',
    template: 'Buscar modelos locales',
  },
  {
    key: 'inference.interface.fusion',
    locale: 'es',
    template: 'Fusión',
  },
  {
    key: 'inference.interface.fusion_json',
    locale: 'es',
    template: 'JSON de {name}',
  },
  {
    key: 'inference.interface.fusions',
    locale: 'es',
    template: 'Fusiones',
  },
  {
    key: 'inference.interface.group_by',
    locale: 'es',
    template: 'Agrupar por',
  },
  {
    key: 'inference.interface.hand_changes_to_the_app_s_structure_to_a_workflow_run',
    locale: 'es',
    template:
      'Delegar los cambios en la estructura de la aplicación a una ejecución de flujo de trabajo',
  },
  {
    key: 'inference.interface.hosted_by_this_app',
    locale: 'es',
    template: 'Alojado por esta aplicación',
  },
  {
    key: 'inference.interface.i_understand_turn_off_local_ai_protection',
    locale: 'es',
    template: 'Lo entiendo: desactivar la protección de IA local',
  },
  {
    key: 'inference.interface.inference',
    locale: 'es',
    template: 'Inferencia',
  },
  {
    key: 'inference.interface.inherit',
    locale: 'es',
    template: 'Heredar ({tier})',
  },
  {
    key: 'inference.interface.key_from',
    locale: 'es',
    template: 'clave de',
  },
  {
    key: 'inference.interface.key_variable',
    locale: 'es',
    template: 'Variable de la clave',
  },
  {
    key: 'inference.interface.key_variable_e_g_openrouter_api_key',
    locale: 'es',
    template: 'variable de la clave (p. ej., OPENROUTER_API_KEY)',
  },
  {
    key: 'inference.interface.level_app',
    locale: 'es',
    template: 'Personalización de la aplicación',
  },
  {
    key: 'inference.interface.level_config',
    locale: 'es',
    template: 'Configuración',
  },
  {
    key: 'inference.interface.level_default',
    locale: 'es',
    template: 'Predeterminado',
  },
  {
    key: 'inference.interface.level_tenant',
    locale: 'es',
    template: 'Personalización del inquilino',
  },
  {
    key: 'inference.interface.local_model_server',
    locale: 'es',
    template: 'Servidor de modelos local',
  },
  {
    key: 'inference.interface.max_bytes_per_call',
    locale: 'es',
    template: 'Máximo de bytes por llamada',
  },
  {
    key: 'inference.interface.model',
    locale: 'es',
    template: 'Modelo',
  },
  {
    key: 'inference.interface.move_down',
    locale: 'es',
    template: 'Bajar {candidate}',
  },
  {
    key: 'inference.interface.move_up',
    locale: 'es',
    template: 'Subir {candidate}',
  },
  {
    key: 'inference.interface.nested_alias',
    locale: 'es',
    template: 'Alias anidado',
  },
  {
    key: 'inference.interface.new_alias_name',
    locale: 'es',
    template: 'Nombre del nuevo alias',
  },
  {
    key: 'inference.interface.new_config_entry',
    locale: 'es',
    template: 'Nueva entrada de configuración',
  },
  {
    key: 'inference.interface.new_fusion_json',
    locale: 'es',
    template: 'JSON de la nueva fusión',
  },
  {
    key: 'inference.interface.no_aliases_are_defined',
    locale: 'es',
    template: 'No hay alias definidos.',
  },
  {
    key: 'inference.interface.no_candidates_yet',
    locale: 'es',
    template: 'Todavía no hay candidatos.',
  },
  {
    key: 'inference.interface.no_fusions_are_defined',
    locale: 'es',
    template: 'No hay fusiones definidas.',
  },
  {
    key: 'inference.interface.no_tier_rows_were_provided',
    locale: 'es',
    template: 'No se proporcionaron filas de niveles.',
  },
  {
    key: 'inference.interface.no_usage_recorded_yet',
    locale: 'es',
    template: 'Todavía no se ha registrado uso.',
  },
  {
    key: 'inference.interface.not_pruned',
    locale: 'es',
    template: 'sin depuración',
  },
  {
    key: 'inference.interface.not_set',
    locale: 'es',
    template: 'sin establecer',
  },
  {
    key: 'inference.interface.not_tested',
    locale: 'es',
    template: 'Sin probar',
  },
  {
    key: 'inference.interface.not_valid_json',
    locale: 'es',
    template: 'JSON no válido.',
  },
  {
    key: 'inference.interface.now',
    locale: 'es',
    template: 'Ahora',
  },
  {
    key: 'inference.interface.off',
    locale: 'es',
    template: 'Desactivado',
  },
  {
    key: 'inference.interface.on',
    locale: 'es',
    template: 'Activado',
  },
  {
    key: 'inference.interface.preset',
    locale: 'es',
    template: 'Preajuste',
  },
  {
    key: 'inference.interface.preview_a_workflow_run_s_changes_before_applying_them',
    locale: 'es',
    template:
      'Revisar los cambios de una ejecución de flujo de trabajo antes de aplicarlos',
  },
  {
    key: 'inference.interface.prompt_key',
    locale: 'es',
    template: 'Clave del prompt',
  },
  {
    key: 'inference.interface.prompt_samples_one',
    locale: 'es',
    template:
      'La configuración establece su propia proporción de muestreo para {count} clave de prompt.',
  },
  {
    key: 'inference.interface.prompt_samples_other',
    locale: 'es',
    template:
      'La configuración establece su propia proporción de muestreo para {count} claves de prompt.',
  },
  {
    key: 'inference.interface.protect_this_computer_from_local_ai_tools',
    locale: 'es',
    template: 'Proteger este equipo frente a las herramientas locales de IA',
  },
  {
    key: 'inference.interface.provider',
    locale: 'es',
    template: 'Proveedor',
  },
  {
    key: 'inference.interface.provider_default',
    locale: 'es',
    template: 'Valor predeterminado del proveedor',
  },
  {
    key: 'inference.interface.reachable',
    locale: 'es',
    template: 'Accesible',
  },
  {
    key: 'inference.interface.remove',
    locale: 'es',
    template: 'Eliminar',
  },
  {
    key: 'inference.interface.remove_alias',
    locale: 'es',
    template: 'Eliminar alias',
  },
  {
    key: 'inference.interface.remove_candidate',
    locale: 'es',
    template: 'Eliminar {candidate}',
  },
  {
    key: 'inference.interface.replace_key',
    locale: 'es',
    template: 'Sustituir la clave',
  },
  {
    key: 'inference.interface.replaces',
    locale: 'es',
    template: 'sustituye a',
  },
  {
    key: 'inference.interface.reset_to_defaults',
    locale: 'es',
    template: 'Restablecer los valores predeterminados',
  },
  {
    key: 'inference.interface.retention',
    locale: 'es',
    template: 'Retención',
  },
  {
    key: 'inference.interface.retention_one',
    locale: 'es',
    template: '{count} día',
  },
  {
    key: 'inference.interface.retention_other',
    locale: 'es',
    template: '{count} días',
  },
  {
    key: 'inference.interface.revert_to_config',
    locale: 'es',
    template: 'Restablecer la configuración',
  },
  {
    key: 'inference.interface.same_as_default',
    locale: 'es',
    template: 'Igual que el valor predeterminado',
  },
  {
    key: 'inference.interface.same_as_default_reverts_to',
    locale: 'es',
    template: '«Igual que el valor predeterminado» restablece:',
  },
  {
    key: 'inference.interface.save',
    locale: 'es',
    template: 'Guardar',
  },
  {
    key: 'inference.interface.save_alias',
    locale: 'es',
    template: 'Guardar alias',
  },
  {
    key: 'inference.interface.save_assistant_settings',
    locale: 'es',
    template: 'Guardar los ajustes del asistente',
  },
  {
    key: 'inference.interface.save_key',
    locale: 'es',
    template: 'Guardar clave',
  },
  {
    key: 'inference.interface.set',
    locale: 'es',
    template: 'establecida',
  },
  {
    key: 'inference.interface.set_by',
    locale: 'es',
    template: 'Establecido por',
  },
  {
    key: 'inference.interface.settings',
    locale: 'es',
    template: 'Ajustes',
  },
  {
    key: 'inference.interface.store_transcripts',
    locale: 'es',
    template: 'Guardar transcripciones',
  },
  {
    key: 'inference.interface.stored',
    locale: 'es',
    template: 'Almacenadas',
  },
  {
    key: 'inference.interface.success_sample_rate',
    locale: 'es',
    template: 'Proporción de muestreo de éxitos',
  },
  {
    key: 'inference.interface.success_sample_rate_0_1',
    locale: 'es',
    template: 'Proporción de muestreo de éxitos (0–1)',
  },
  {
    key: 'inference.interface.target_for',
    locale: 'es',
    template: 'Destino de',
  },
  {
    key: 'inference.interface.template',
    locale: 'es',
    template: 'Plantilla',
  },
  {
    key: 'inference.interface.test',
    locale: 'es',
    template: 'Probar',
  },
  {
    key: 'inference.interface.test_connection',
    locale: 'es',
    template: 'Probar conexión',
  },
  {
    key: 'inference.interface.testing',
    locale: 'es',
    template: 'Probando…',
  },
  {
    key: 'inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint',
    locale: 'es',
    template:
      'La clave se almacena en el servidor y solo se envía al punto de conexión de este proveedor.',
  },
  {
    key: 'inference.interface.the_key_was_not_saved',
    locale: 'es',
    template: 'No se guardó la clave.',
  },
  {
    key: 'inference.interface.the_test_could_not_run',
    locale: 'es',
    template: 'No se pudo ejecutar la prueba.',
  },
  {
    key: 'inference.interface.this_tenant_binding_is_no_longer_on_the_allow_list_and_is_not_in_effect',
    locale: 'es',
    template:
      'Esta vinculación del inquilino ya no está en la lista de permitidos y no está vigente.',
  },
  {
    key: 'inference.interface.tier',
    locale: 'es',
    template: 'Nivel',
  },
  {
    key: 'inference.interface.tier_ladder',
    locale: 'es',
    template: 'Escala de niveles',
  },
  {
    key: 'inference.interface.tokens',
    locale: 'es',
    template: 'Tokens',
  },
  {
    key: 'inference.interface.transcripts',
    locale: 'es',
    template: 'Transcripciones',
  },
  {
    key: 'inference.interface.transcripts_off',
    locale: 'es',
    template:
      'Las transcripciones están desactivadas; actívelas con inference.transcripts.enabled (Avanzado, Transcripciones) o SMRT_INFERENCE_TRANSCRIPTS=1.',
  },
  {
    key: 'inference.interface.unattributed',
    locale: 'es',
    template: '(sin atribuir)',
  },
  {
    key: 'inference.interface.uncosted',
    locale: 'es',
    template: '({count} sin coste calculado)',
  },
  {
    key: 'inference.interface.usage',
    locale: 'es',
    template: 'Uso',
  },
  {
    key: 'inference.interface.when_on_claude_code_and_codex_use_the_app_s_protected_tool_setup_when_off_they_can_use_their_own_tools_settings_and_plugins_in_the_app_s_data_folder',
    locale: 'es',
    template:
      'Al activarse, Claude Code y Codex usan la configuración protegida de herramientas de la aplicación. Al desactivarse, pueden usar sus propias herramientas, ajustes y complementos en la carpeta de datos de la aplicación.',
  },
];
