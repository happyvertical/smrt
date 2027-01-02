import type { ApplicationMessage } from './catalog.js';

/** Spanish interface messages for the foundation playground. */
export const playgroundSpanishMessages: readonly ApplicationMessage[] =
  Object.entries({
    'ui.playground.styleless_mode': 'Modo sin estilos',
    'ui.playground.layout_kept_look_removed':
      'Se conserva la distribución y se elimina la apariencia',
    'ui.playground.apply_unstyled_css': 'Aplicar unstyled.css',
    'ui.playground.with_the_toggle_on_every_component_below_keeps_its_layout_and_loses_its_themed_look_the_page_chrome_':
      'Al activar el interruptor, cada componente de abajo conserva su distribución y pierde la apariencia del tema. La estructura de la página no es un componente smrt, por lo que no cambia.',
    'ui.playground.buttons_and_badges': 'Botones e insignias',
    'ui.playground.primary': 'Principal',
    'ui.playground.secondary': 'Secundario',
    'ui.playground.draft': 'Borrador',
    'ui.playground.card': 'Tarjeta',
    'ui.playground.workspace': 'Espacio de trabajo',
    'ui.playground.card_body_text_keeps_its_spacing_and_flow':
      'El texto de la tarjeta conserva su espaciado y distribución.',
    'ui.playground.open': 'Abrir',
    'ui.playground.alert': 'Alerta',
    'ui.playground.the_index_refreshes_in_the_background':
      'El índice se actualiza en segundo plano.',
    'ui.playground.form_controls': 'Controles de formulario',
    'ui.playground.owner': 'Propietario',
    'ui.playground.member': 'Miembro',
    'ui.playground.tabs': 'Pestañas',
    'ui.playground.filter': 'Filtro',
    'ui.playground.information': 'Información',
    'ui.playground.name': 'Nombre',
    'ui.playground.send_updates': 'Enviar novedades',
    'ui.playground.enable_alerts': 'Activar alertas',
    'ui.playground.overview': 'Resumen',
    'ui.playground.activity': 'Actividad',
    'ui.playground.settings': 'Configuración',
    'ui.playground.provider_free': 'Sin proveedor',
    'ui.playground.native_semantics_shared_focus_states_and_the_active_playground_theme':
      'Semántica nativa, estados de foco compartidos y el tema activo del entorno de pruebas.',
    'ui.playground.ready': 'Listo',
    'ui.playground.admin': 'Administrador',
    'ui.playground.editor': 'Editor',
    'ui.playground.viewer': 'Lector',
    'ui.playground.save_changes': 'Guardar cambios',
    'ui.playground.duplicate': 'Duplicar',
    'ui.playground.cancel': 'Cancelar',
    'ui.playground.delete': 'Eliminar',
    'ui.playground.disabled': 'Desactivado',
    'ui.playground.status': 'Estado',
    'ui.playground.default': 'Predeterminado',
    'ui.playground.success': 'Éxito',
    'ui.playground.warning': 'Advertencia',
    'ui.playground.error': 'Error',
    'ui.playground.standard_text_input': 'Campo de texto estándar',
    'ui.playground.email': 'Correo electrónico',
    'ui.playground.native_email_validation':
      'Validación nativa del correo electrónico',
    'ui.playground.seats': 'Plazas',
    'ui.playground.numeric_input': 'Campo numérico',
    'ui.playground.start_date': 'Fecha de inicio',
    'ui.playground.native_date_picker': 'Selector de fecha nativo',
    'ui.playground.role': 'Rol',
    'ui.playground.native_select_with_themed_chrome':
      'Selector nativo con la apariencia del tema',
    'ui.playground.workspace_key': 'Clave del espacio de trabajo',
    'ui.playground.that_key_is_already_in_use': 'Esa clave ya está en uso',
    'ui.playground.notes': 'Notas',
    'ui.playground.resizable_multiline_input':
      'Campo de varias líneas con tamaño ajustable',
    'ui.playground.workspace_enabled': 'Espacio de trabajo activado',
    'ui.playground.unavailable_setting': 'Opción no disponible',
    'ui.playground.badge_variants': 'Variantes de insignias',
    'ui.playground.calendar': 'Calendario',
    'ui.playground.mode': 'Modo',
    'ui.playground.auto': 'Automático',
    'ui.playground.month': 'Mes',
    'ui.playground.week': 'Semana',
    'ui.playground.agenda': 'Agenda',
    'ui.playground.touch_density': 'Densidad táctil',
    'ui.playground.keypad_and_document_viewer':
      'Teclado numérico y visor de documentos',
    'ui.playground.every_key_and_control_is_at_least_4rem_money_is_carried_as_integer_minor_units_the_viewer_reads_thro':
      'Cada tecla y control mide al menos 4rem. Los importes se representan como unidades menores enteras; el visor lee mediante una función fetch inyectada y nunca dirige un elemento a la API.',
    'ui.playground.quantity': 'Cantidad',
    'ui.playground.money_usd': 'Importe (USD)',
    'ui.playground.document': 'Documento',
    'ui.playground.sample_shop_print': 'Plano de taller de ejemplo',
    'ui.playground.feedback_and_disclosure': 'Avisos y contenido desplegable',
    'ui.playground.status_progress_overlays_and_layered_interaction':
      'Estado, progreso, superposiciones e interacción por capas',
    'ui.playground.show_toast': 'Mostrar aviso',
    'ui.playground.open_drawer': 'Abrir panel lateral',
    'ui.playground.alerts': 'Alertas',
    'ui.playground.the_index_will_refresh_in_the_background':
      'El índice se actualizará en segundo plano.',
    'ui.playground.your_changes_are_live': 'Los cambios ya están publicados.',
    'ui.playground.two_fields_use_inherited_defaults':
      'Dos campos usan valores predeterminados heredados.',
    'ui.playground.reconnect_before_submitting':
      'Vuelva a conectarse antes de enviar.',
    'ui.playground.progress_and_measurement': 'Progreso y medición',
    'ui.playground.determinate': 'Determinado',
    'ui.playground.indeterminate': 'Indeterminado',
    'ui.playground.circular': 'Circular',
    'ui.playground.meter': 'Medidor',
    'ui.playground.layered_interaction': 'Interacción por capas',
    'ui.playground.agent_confirm': 'Confirmar la acción de un agente',
    'ui.playground.agent_confirm_ask': 'Pedir confirmación',
    'ui.playground.agent_confirm_ask_long': 'Pedir con una solicitud larga',
    'ui.playground.agent_confirm_script_click':
      'Pedir y pulsar Permitir con un script',
    'ui.playground.agent_confirm_action': 'Eliminar proyecto',
    'ui.playground.agent_confirm_target': 'Boletín de primavera',
    'ui.playground.agent_confirm_reason': 'Motivo',
    'ui.playground.agent_confirm_reason_text':
      'El boletín fue reemplazado y nadie lo ha abierto desde marzo.',
    'ui.playground.agent_confirm_label': 'Eliminar',
    'ui.playground.agent_confirm_waiting': 'Esperando a la persona',
    'ui.playground.agent_confirm_allowed': 'Permitido',
    'ui.playground.agent_confirm_refused': 'Rechazado',
    'ui.playground.quick_filters': 'Filtros rápidos',
    'ui.playground.use_a_popover_for_lightweight_contextual_controls':
      'Use un cuadro emergente para controles contextuales sencillos.',
    'ui.playground.native_details_semantics_for_independent_content':
      'Semántica nativa de detalles para contenido independiente.',
    'ui.playground.single_open_accordion_by_default':
      'El acordeón permite una sola sección abierta de forma predeterminada.',
    'ui.playground.keyboard_controls_labelled_regions_and_reduced_motion_support':
      'Controles de teclado, regiones etiquetadas y compatibilidad con movimiento reducido.',
    'ui.playground.progress_value': 'Valor del progreso',
    'ui.playground.drawers_share_the_modal_focus_and_dismissal_contract':
      'Los paneles laterales comparten las reglas de foco y cierre de las ventanas modales.',
    'ui.playground.done': 'Listo',
    'ui.playground.published': 'Publicado',
    'ui.playground.review_needed': 'Revisión necesaria',
    'ui.playground.connection_lost': 'Conexión perdida',
    'ui.playground.upload_progress': 'Progreso de carga',
    'ui.playground.preparing_files': 'Preparando archivos',
    'ui.playground.analysis_progress': 'Progreso del análisis',
    'ui.playground.storage_used': 'Almacenamiento utilizado',
    'ui.playground.synchronizing': 'Sincronizando',
    'ui.playground.filter_options': 'Opciones de filtro',
    'ui.playground.actions': 'Acciones',
    'ui.playground.disclosure_details': 'Detalles desplegables',
    'ui.playground.behavior': 'Comportamiento',
    'ui.playground.accessibility': 'Accesibilidad',
    'ui.playground.workspace_details': 'Detalles del espacio de trabajo',
    'ui.playground.edit': 'Editar',
    'ui.playground.archive': 'Archivar',
    'ui.playground.addressable_controls': 'Controles identificables',
    'ui.playground.interactive_form_foundation':
      'Base de formularios interactivos',
    'ui.playground.every_control_exposes_stable_identity_capability_state_and_consent_aware_mutation_hooks':
      'Cada control expone una identidad estable, capacidades, estado y mecanismos de modificación que respetan el consentimiento.',
    'ui.playground.highlight_country': 'Resaltar país',
    'ui.playground.stage_volume_72': 'Preparar volumen 72',
    'ui.playground.stage_country_us': 'Preparar país US',
    'ui.playground.choice_and_state': 'Selección y estado',
    'ui.playground.pin_workspace': 'Fijar espacio de trabajo',
    'ui.playground.ranges': 'Intervalos',
    'ui.playground.structured_input': 'Entrada estructurada',
    'ui.playground.foundation_controls': 'Controles básicos',
    'ui.playground.accept_terms': 'Aceptar las condiciones',
    'ui.playground.notifications': 'Notificaciones',
    'ui.playground.view_mode': 'Modo de vista',
    'ui.playground.region': 'Región',
    'ui.playground.volume': 'Volumen',
    'ui.playground.budget_range': 'Intervalo de presupuesto',
    'ui.playground.country': 'País',
    'ui.playground.customer': 'Cliente',
    'ui.playground.search_by_name_or_email':
      'Buscar por nombre o correo electrónico',
    'ui.playground.channels': 'Canales',
    'ui.playground.topics': 'Temas',
    'ui.playground.publish_date': 'Fecha de publicación',
    'ui.playground.publish_time': 'Hora de publicación',
    'ui.playground.assets': 'Recursos',
    'ui.playground.grid': 'Cuadrícula',
    'ui.playground.list': 'Lista',
    'ui.playground.table': 'Tabla',
    'ui.playground.west': 'Oeste',
    'ui.playground.central': 'Centro',
    'ui.playground.east': 'Este',
    'ui.playground.sms': 'SMS',
    'ui.playground.push': 'Notificaciones push',
    'ui.playground.canada': 'Canadá',
    'ui.playground.united_states': 'Estados Unidos',
    'ui.playground.mexico': 'México',
    'ui.playground.choose_the_capabilities_assigned_to_this_role':
      'Elija las capacidades asignadas a este rol.',
    'ui.playground.reusable_content_pattern':
      'Patrón de contenido reutilizable',
    'ui.playground.collection_list_and_toolbar':
      'Lista de colección y barra de herramientas',
    'ui.playground.search_switch_between_list_and_grid_views_select_items_and_use_item_actions_across_empty_and_loading':
      'Busque, cambie entre las vistas de lista y cuadrícula, seleccione elementos y use sus acciones, incluidos los estados vacío y de carga.',
    'ui.playground.new_article': 'Nuevo artículo',
    'ui.playground.clear': 'Borrar',
    'ui.playground.no_matching_content': 'No hay contenido coincidente',
    'ui.playground.try_a_broader_search': 'Pruebe una búsqueda más amplia.',
    'ui.playground.native_form_capture': 'Captura mediante formulario nativo',
    'ui.playground.camera_and_signature': 'Cámara y firma',
    'ui.playground.both_controls_post_their_file_through_a_plain_multipart_form_no_hidden_input_is_wired_by_the_page':
      'Ambos controles envían su archivo mediante un formulario multiparte sencillo; la página no conecta ningún campo oculto.',
    'ui.playground.submit': 'Enviar',
    'ui.playground.camera_on': 'Cámara activada',
    'ui.playground.stylus_only': 'Solo lápiz óptico',
    'ui.playground.localized_country_and_currency_choices_province_choices_cover_canada_and_the_united_states_other_cou':
      'Opciones de país y moneda localizadas. Las provincias abarcan Canadá y Estados Unidos; los demás países admiten texto libre. Al cambiar de país se conserva la región introducida para revisarla.',
    'ui.playground.inspect_values': 'Inspeccionar valores',
    'ui.playground.currency': 'Moneda',
    'ui.playground.province_state': 'Provincia o estado',
    'ui.playground.submitted_codes': 'Códigos enviados',
    'ui.playground.interactive_data': 'Datos interactivos',
    'ui.playground.workspace_users': 'Usuarios del espacio de trabajo',
    'ui.playground.sort_columns_select_rows_and_toggle_the_loading_or_dense_states':
      'Ordene columnas, seleccione filas y active los estados de carga o de filas compactas.',
    'ui.playground.report_structure': 'Estructura del informe',
    'ui.playground.forecast_report': 'Informe de previsiones',
    'ui.playground.grouped_headers_structural_totals_restored_widths_and_pinned_status_action_columns':
      'Encabezados agrupados, totales estructurales, anchos restaurados y columnas de estado y acciones fijadas.',
    'ui.playground.restore_saved_layout': 'Restaurar distribución guardada',
    'ui.playground.manual_query_and_async_states':
      'Consulta manual y estados asíncronos',
    'ui.playground.server_owned_results':
      'Resultados gestionados por el servidor',
    'ui.playground.supplied_rows_remain_usable_through_refresh_stale_and_error_states_the_caller_owns_query_revisions_a':
      'Las filas proporcionadas siguen disponibles durante los estados de actualización, desactualización y error. Quien llama gestiona las revisiones de la consulta y descarta las respuestas tardías.',
    'ui.playground.show_stale_result': 'Mostrar resultado desactualizado',
    'ui.playground.accept_newer_result': 'Aceptar resultado más reciente',
    'ui.playground.show_failure': 'Mostrar fallo',
    'ui.playground.select_all_120_matching':
      'Seleccionar las 120 coincidencias',
    'ui.playground.scale_boundary': 'Límite de escala',
    'ui.playground.virtualized_result_window':
      'Ventana de resultados virtualizada',
    'ui.playground.a_fixed_height_keyboard_scrollable_body_renders_a_stable_row_key_window_while_its_semantic_header_re':
      'Un cuerpo de altura fija, desplazable con el teclado, muestra una ventana con claves de fila estables mientras el encabezado semántico permanece visible.',
    'ui.playground.release_conformance': 'Conformidad de la versión',
    'ui.playground.every_supported_datatable_surface':
      'Todas las funciones admitidas de DataTable',
    'ui.playground.empty_state': 'Estado vacío',
    'ui.playground.the_same_columns_with_no_records':
      'Las mismas columnas sin registros.',
    'ui.playground.table_display_controls':
      'Controles de visualización de la tabla',
    'ui.playground.dense_rows': 'Filas compactas',
    'ui.playground.loading_state': 'Estado de carga',
    'ui.playground.manual_query_controls': 'Controles de consulta manual',
    'ui.playground.manual_workspace_report':
      'Informe manual del espacio de trabajo',
    'ui.playground.virtual_workspace_report':
      'Informe virtual del espacio de trabajo',
    'ui.playground.empty_workspace_users':
      'Usuarios del espacio de trabajo vacíos',
    'ui.playground.last_seen': 'Última actividad',
    'ui.playground.account': 'Cuenta',
    'ui.playground.dimensions': 'Dimensiones',
    'ui.playground.actual': 'Real',
    'ui.playground.performance': 'Rendimiento',
    'ui.playground.forecast': 'Previsión',
    'ui.playground.variance': 'Desviación',
    'ui.playground.action': 'Acción',
    'ui.playground.current_forecast': 'Previsión actual',
    'ui.playground.all_accounts': 'Todas las cuentas',
    'ui.playground.submit_the_form_to_test_its_event_handling':
      'Envíe el formulario para probar la gestión de eventos.',
    'ui.playground.saved_count_time': 'Guardado {count} vez.',
    'ui.playground.saved_count_times': 'Guardado {count} veces.',
    'ui.playground.month_grid_all_day_bands_and_the_phone_agenda_zone':
      'Cuadrícula mensual, franjas de día completo y agenda para teléfonos ({zone})',
    'ui.playground.selected_title': 'Seleccionado: {title}',
    'ui.playground.type_an_amount': 'Introduzca un importe.',
    'ui.playground.count_minor_units': '{count} unidades menores',
    'ui.playground.pcs': 'uds.',
    'ui.playground.settings_saved': 'Configuración guardada',
    'ui.playground.empty_file': '(archivo vacío)',
    'ui.playground.submit_the_form_to_list_what_a_native_multipart_post_would_send':
      'Envíe el formulario para ver qué enviaría un envío multiparte nativo.',
    'ui.playground.command_action_completed_for_control':
      'Comando {action} completado para {control}.',
    'ui.playground.command_denied': 'Comando rechazado.',
    'ui.playground.controls_are_ready_for_direct_use_or_agent_guidance':
      'Los controles están listos para su uso directo o mediante un agente.',
    'ui.playground.agent_status_review_staged_changes_in_the_form_before_applying_or_discarding_them':
      'Agente: {status} Revise los cambios preparados en el formulario antes de aplicarlos o descartarlos.',
    'ui.playground.count_selected': '{count} seleccionados',
    'ui.playground.clear_active_filter': 'Borrar filtro de activos',
    'ui.playground.show_active': 'Mostrar activos',
    'ui.playground.clear_manual_filter': 'Borrar filtro manual',
    'ui.playground.request_manual_filter': 'Solicitar filtro manual',
    'ui.playground.revision_revision': 'Revisión {revision}',
    'ui.playground.all_matching_selection_is_bound_to_revision':
      'La selección de todas las coincidencias está vinculada a {revision}.',
    'ui.playground.the_query_failed_retry_to_request_the_current_revision':
      'La consulta falló. Reintente para solicitar la revisión actual.',
    'ui.playground.column_ascending': '{column}: ascendente',
    'ui.playground.none': 'Ninguno',
    'ui.playground.sort_sorting': 'Orden: {sorting}',
    'ui.playground.ui_foundation': 'Base de la interfaz',
    'ui.playground.provider_free_controls_and_data_primitives_rendered_in_the_active_s_m_r_t_theme':
      'Controles y componentes básicos de datos sin proveedor, representados con el tema activo de smrt.',
    'ui.playground.permission_picker': 'Selector de permisos',
    'ui.playground.grouped_searchable_native_form_permission_grants_with_retained_server_retry_selections':
      'Asignaciones de permisos agrupadas y con búsqueda en un formulario nativo, que conserva las selecciones al reintentar en el servidor.',
    'ui.playground.interactive': 'Interactivo',
    'ui.playground.currency_country_province': 'Moneda, país y provincia',
    'ui.playground.localized_code_choices_retained_values_and_free_text_regions':
      'Opciones de códigos localizadas, valores conservados y regiones de texto libre.',
    'ui.playground.base_controls': 'Controles básicos',
    'ui.playground.inputs_select_textarea_toggle_form_grouping_buttons_and_status_badges':
      'Campos de entrada, selectores, áreas de texto, interruptores, grupos de formulario, botones e insignias de estado.',
    'ui.playground.interactive_controls': 'Controles interactivos',
    'ui.playground.checkboxes_switches_radios_sliders_ranges_segmented_choices_comboboxes_multiselect_tags_date_time_fi':
      'Casillas, interruptores, opciones exclusivas, deslizadores, intervalos, opciones segmentadas, cuadros combinados, selección múltiple, etiquetas, fecha y hora, archivos e interacción con agentes.',
    'ui.playground.feedback_overlays': 'Avisos y superposiciones',
    'ui.playground.alerts_toasts_progress_meters_spinners_popovers_menus_disclosure_accordions_and_drawers':
      'Alertas, avisos, progreso, medidores, indicadores de carga, cuadros emergentes, menús, contenido desplegable, acordeones y paneles laterales.',
    'ui.playground.collections_content_lists':
      'Colecciones y listas de contenido',
    'ui.playground.reusable_collection_toolbar_and_selectable_list_grid_pattern_for_content_heavy_applications':
      'Barra de herramientas de colección reutilizable y patrón de lista o cuadrícula con selección para aplicaciones con mucho contenido.',
    'ui.playground.data_table': 'Tabla de datos',
    'ui.playground.accessible_local_and_manual_tables_with_query_lifecycle_states_grouped_reports_saved_layout_responsi':
      'Tablas accesibles locales y manuales con estados del ciclo de consulta, informes agrupados, distribución guardada, desbordamiento adaptable y virtualización.',
    'ui.playground.time_zone_aware_month_grid_with_all_day_bands_and_n_more_and_the_phone_agenda_day_strip_day_list':
      'Cuadrícula mensual con zona horaria, franjas de día completo y «+N más», y agenda para teléfonos con tira de días y lista diaria.',
    'ui.playground.camera_signature_capture': 'Captura de cámara y firma',
    'ui.playground.live_camera_capture_with_review_and_retake_and_a_stylus_aware_signature_pad_both_posting_files_throu':
      'Captura de cámara en directo con revisión y repetición, y panel de firma compatible con lápiz óptico; ambos envían archivos mediante un formulario multiparte nativo.',
    'ui.playground.styleless_mode_heading': 'Modo sin estilos',
    'ui.playground.toggle_unstyled_css_across_the_catalogue_components_keep_layout_and_drop_their_themed_look_so_consum':
      'Active unstyled.css en todo el catálogo: los componentes conservan su distribución y eliminan la apariencia del tema para que el CSS de la aplicación pueda darles otro estilo.',
    'ui.playground.touch_keypad_document_viewer':
      'Teclado táctil y visor de documentos',
    'ui.playground.glove_sized_number_money_keypad_with_integer_minor_units_and_a_pinch_zoom_document_viewer_that_reads':
      'Teclado numérico y monetario para usar con guantes, con unidades menores enteras, y visor de documentos con zoom de pellizco que lee archivos mediante una función fetch inyectada.',
    'ui.playground.column_descending': '{column}: descendente',
    'ui.playground.team': 'Equipo',
    'ui.playground.semantic_interaction_caption_rowkey_selection_keyboard_row_actions':
      'Interacción semántica: título, rowKey, selección y acciones de fila con el teclado',
    'ui.playground.manual_query_ownership_modes_totalrows_query_revision_allmatching_selection':
      'Gestión de consultas manuales: modes, totalRows, revisión de consulta y selección allMatching',
    'ui.playground.async_lifecycle_loading_refreshing_stale_partial_results_retry':
      'Ciclo de vida asíncrono: carga, actualización, datos desactualizados, resultados parciales y reintento',
    'ui.playground.responsive_overflow_responsive_metadata_named_overflow_region_keyboard_scroll':
      'Desbordamiento adaptable: metadatos adaptables, región de desbordamiento con nombre y desplazamiento con el teclado',
    'ui.playground.report_layout_grouped_headers_structural_rows_widths_pinning':
      'Distribución del informe: encabezados agrupados, filas estructurales, anchos y fijación',
    'ui.playground.scale_and_virtualization_rowkey_virtual_body_stable_focus_footer_reachability':
      'Escala y virtualización: rowKey, cuerpo virtual, foco estable y acceso al pie',
  }).map(([key, template]) => ({ key, locale: 'es', template }));
