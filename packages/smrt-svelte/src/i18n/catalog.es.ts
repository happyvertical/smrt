/** Complete Spanish templates; pure data, safe on the server. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'ui.assistant_tools.agent_title':
    'Un asistente quiere usar sus conversaciones',
  'ui.assistant_tools.agent_message': 'Revise lo que enviará.',
  'ui.support.agent_title': 'Un asistente quiere contactar con soporte',
  'ui.support.agent_message': 'Revise lo que enviará.',
  'ui.operations.choose_option': 'Elija una opción',
  'ui.operations.row': 'Fila {number}',
  'ui.operations.add_row': 'Añadir una fila (opcional)',
  'ui.operations.remove_row': 'Quitar esta fila',
  'ui.operations.previous': 'Resultados anteriores',
  'ui.operations.more': 'Más resultados',
  'ui.recipe_settings.agent_title': 'Un asistente quiere cambiar los ajustes',
  'ui.recipe_settings.agent_allow': 'Permitir',
  'ui.recipe_settings.agent_deny': 'No permitir',
  'ui.recipe_settings.agent_message':
    'Revise lo que se enviará. Las claves están ocultas.',
  'ui.recipe_settings.failed': 'La solicitud falló.',
  'ui.recipe_settings.invalid': 'No se aceptaron esos valores.',
  'ui.recipe_settings.forbidden': 'No tiene permiso para hacer esto.',
  'ui.recipe_settings.conflict': 'Este ajuste no se puede cambiar aquí.',
  'ui.recipe_settings.unavailable':
    'El almacenamiento de ajustes no está disponible.',
  'ui.recipe_settings.loading': 'Cargando ajustes…',
  'ui.recipe_settings.save': 'Guardar',
  'ui.recipe_settings.reset': 'Usar el valor predeterminado de la aplicación',
  'ui.recipe_settings.test': 'Probar conexión',
  'ui.recipe_settings.remove': 'Quitar',
  'ui.recipe_settings.my_language': 'Su idioma',
  'ui.recipe_settings.language': 'Idioma',
  'ui.recipe_settings.follow_default':
    'Predeterminado de la organización ({language})',
  'ui.recipe_settings.organisation': 'Organización',
  'ui.recipe_settings.offered': 'Idiomas disponibles',
  'ui.recipe_settings.default_language': 'Idioma predeterminado',
  'ui.recipe_settings.my_provider': 'Su proveedor de IA',
  'ui.recipe_settings.provider': 'Proveedor',
  'ui.recipe_settings.base_url': 'Dirección del servidor',
  'ui.recipe_settings.model': 'Modelo',
  'ui.recipe_settings.api_key':
    'Clave de API (deje vacío para conservar la guardada)',
  'ui.recipe_settings.new_api_key': 'Clave de API',
  'ui.recipe_settings.key_stored': 'Hay una clave guardada.',
  'ui.recipe_settings.no_key': 'No hay ninguna clave guardada.',
  'ui.recipe_settings.read_only': 'Ajustes de solo lectura.',
  'ui.recipe_settings.not_set': 'No hay ningún proveedor guardado aquí.',
  'ui.recipe_settings.managed': 'Administrado por la plataforma.',
  'ui.recipe_settings.unusable':
    'Esta dirección de servidor ya no está permitida.',
  'ui.recipe_settings.off': 'La IA está desactivada aquí.',
  'ui.recipe_settings.reachable': 'El proveedor respondió.',
  'ui.recipe_settings.unreachable': 'El proveedor no aceptó la solicitud.',
  'ui.board.role_description': 'tablero',
  'ui.activity_status.completed': 'Completada',
  'ui.activity_status.canceled': 'Cancelada',
  'ui.workspace_shell.mode_active': 'Activo',
  'ui.workspace_shell.mode_offline': 'Sin conexión',
  'ui.workspace_shell.mode_local_only': 'Solo local',
  'ui.workspace_shell.mode_attention': 'Requiere atención',
  'ui.tools_dock.tool_button': 'Herramienta {label}',
  'ui.command_palette.modifier_ctrl': 'Ctrl',
  'ui.command_palette.modifier_meta': 'Meta',
  'ui.command_palette.modifier_alt': 'Alt',
  'ui.command_palette.modifier_shift': 'Mayús',
  'ui.screens.policy_mismatch':
    'La política de campos corresponde a «{policyObject}», no a «{screenObject}».',
  'ui.list_surface.refresh': 'Actualizar',
  'ui.list_surface.sort': 'Ordenar',
  'ui.list_surface.sort_description':
    'Cambia el orden de la lista como lo hacen sus encabezados de columna. Carga útil: {payload} con una sola regla; columnas ordenables: {columns}. El orden actual está en state.sort.',
  'ui.list_surface.find': 'Buscar',
  'ui.list_surface.find_description':
    'Busca filas por {labels}. Carga útil: {payload}. Las filas que contienen el texto, sin distinguir mayúsculas y minúsculas, se publican en state.rows. Envía texto vacío para borrar la búsqueda.',
  'ui.application_data_inspection.title':
    'Inspección de datos de la aplicación',
  'ui.application_data_inspection.refresh': 'Actualizar diagnóstico',
  'ui.application_data_inspection.unavailable': 'Diagnóstico no disponible',
  'ui.application_data_inspection.total':
    'Se muestran {shown} de {total} vistas',
  'ui.application_data_inspection.dependencies': 'Dependencias',
  'ui.application_data_inspection.policy': 'Política',
  'ui.application_data_inspection.status': 'Estado',
  'ui.application_data_inspection.subscribers': 'Suscriptores',
  'ui.application_data_inspection.inFlight': 'En curso',
  'ui.application_data_inspection.yes': 'Sí',
  'ui.application_data_inspection.no': 'No',
  'ui.application_data_inspection.updatedAt': 'Actualización (ms Unix)',
  'ui.application_data_inspection.source': 'Origen',
  'ui.application_data_inspection.reason': 'Motivo',
  'ui.application_data_inspection.hits': 'Aciertos',
  'ui.application_data_inspection.misses': 'Fallos de caché',
  'ui.application_data_inspection.failure': 'Error',
  'ui.application_data_inspection.lastRefreshAt':
    'Última actualización (ms Unix)',
  'ui.application_data_inspection.ageMs': 'Antigüedad (ms)',
  'ui.webmcp_ui.list_form_controls':
    'Lista los controles montados actualmente en los formularios de smrt.',
  'ui.webmcp_ui.inspect_form_control':
    'Inspecciona un control de formulario de smrt que esté montado.',
  'ui.webmcp_ui.execute_form_control':
    'Ejecuta un comando permitido en un control de formulario de smrt montado. Los cambios del agente requieren consentimiento. El agente nunca mueve el foco del teclado: `focus` desplaza la vista hasta el control y lo resalta.',
  'ui.webmcp_ui.list_data_surfaces':
    'Lista las superficies de datos montadas actualmente en este Provider de smrt.',
  'ui.webmcp_ui.inspect_data_surface':
    'Inspecciona una superficie de datos de smrt que esté montada.',
  'ui.webmcp_ui.execute_data_surface_control':
    'Ejecuta un comando acotado sobre el estado visible de una superficie de datos de smrt montada.',
  'ui.importExport.failure.generic': 'La solicitud falló. Inténtalo de nuevo.',
  'ui.importExport.failure.reference':
    'La solicitud falló. Referencia: {requestId}.',
  // Product wordmark, intentionally locale-neutral.
  'ui.form.smrt_wordmark': 'smrt',
  'ui.cookbook.brand_colour': 'Color de marca',
  'ui.phone_top_bar.default_back': 'Atrás',
  'ui.connect_ai.compact_use': 'Usar {tool}',
  'ui.connect_ai.compact_signed_in_as': 'Sesión iniciada como {account}.',
  'ui.connect_ai.compact_finish': 'Termina de iniciar sesión en el navegador.',
  'ui.connect_ai.compact_description':
    'Usa tu propio plan de ChatGPT. Una versión preliminar para aplicaciones de código abierto.',
  'ui.connect_ai.compact_install': 'Cómo instalar',
  'ui.screens.name': 'Nombre',
  'ui.overview.section_records': 'Registros de {model}',
  'ui.hotkey_input.off': 'Desactivado',
  'ui.workspace_shell.close_navigation': 'Cerrar navegación',
  'ui.form.extracting': 'Extrayendo campos del formulario…',
  'ui.localized.a_i_loading_overlay.ai_ready': 'IA lista',
  'ui.localized.a_i_loading_overlay.checking_ai_capabilities':
    'Comprobando las capacidades de IA...',
  'ui.localized.a_i_loading_overlay.downloading_ai_models':
    'Descargando modelos de IA...',
  'ui.localized.a_i_loading_overlay.error_loading_ai': 'Error al cargar la IA',
  'ui.localized.a_i_loading_overlay.initializing_ai': 'Inicializando la IA...',
  'ui.localized.a_i_loading_overlay.loading': 'Cargando...',
  'ui.localized.activity_badge.running_activities': 'Actividades en curso',
  'ui.activity_feed.advance_job': 'Avanzar tarea',
  'ui.activity_feed.clear_finished': 'Borrar finalizadas',
  'ui.activity_feed.complete_job': 'Completar tarea',
  'ui.activity_feed.description':
    'Una colección en vivo de smrt-web sincronizada con el registro de actividad de la interfaz.',
  'ui.activity_feed.enqueue_job': 'Añadir tarea a la cola',
  'ui.activity_feed.fail_job': 'Marcar tarea como fallida',
  'ui.activity_feed.job_label': 'Tarea de renderizado',
  'ui.activity_feed.no_rows': 'Aún no hay filas',
  'ui.activity_feed.rows_heading': 'Filas de la colección subyacente',
  'ui.activity_feed.title': 'Actividad en vivo',
  'ui.activity_item.cancel': 'Cancelar',
  'ui.activity_item.dismiss_item': 'Descartar {title}',
  'ui.activity_item.just_now': 'ahora mismo',
  'ui.activity_item.restore': 'Restaurar',
  'ui.activity_item.restore_item': 'Restaurar {title}',
  'ui.activity_item.view': 'Ver',
  'ui.activity_list.caught_up': 'Ya estás al día.',
  'ui.activity_list.dismiss_visible': 'Descartar visibles',
  'ui.activity_list.empty': 'Sin actividades',
  'ui.activity_list.filter_all': 'Todas',
  'ui.activity_list.filter_by_source': 'Filtrar actividad por origen',
  'ui.activity_list.hide_dismissed': 'Ocultar descartadas ({count})',
  'ui.activity_list.no_activity': 'Sin actividad.',
  'ui.activity_list.no_matching_activity': 'No hay actividad coincidente.',
  'ui.activity_list.show_dismissed': 'Mostrar descartadas ({count})',
  'ui.activity_list.undo': 'Deshacer',
  'ui.activity_ticker.empty': 'Sin procesos activos',
  'ui.activity_ticker.label': 'Procesos en curso',
  'ui.activity_ticker.pause': 'Pausar el desplazamiento de actividades',
  'ui.activity_ticker.queued': 'En cola',
  'ui.activity_ticker.resume': 'Reanudar el desplazamiento de actividades',
  'ui.activity_toasts.dismiss': 'Descartar notificación de actividad',
  'ui.activity_toasts.dismiss_action': 'Descartar',
  'ui.localized.address_input.alberta': 'Alberta',
  'ui.localized.address_input.british_columbia': 'Columbia Británica',
  'ui.localized.address_input.california': 'California',
  'ui.localized.address_input.canada': 'Canadá',
  'ui.localized.address_input.city': 'Ciudad',
  'ui.address_input.city_placeholder': 'Ciudad',
  'ui.localized.address_input.country': 'País',
  'ui.localized.address_input.florida': 'Florida',
  'ui.localized.address_input.manitoba': 'Manitoba',
  'ui.localized.address_input.new_brunswick': 'Nuevo Brunswick',
  'ui.localized.address_input.new_york': 'Nueva York',
  'ui.localized.address_input.newfoundland_and_labrador':
    'Terranova y Labrador',
  'ui.localized.address_input.northwest_territories':
    'Territorios del Noroeste',
  'ui.localized.address_input.nova_scotia': 'Nueva Escocia',
  'ui.localized.address_input.nunavut': 'Nunavut',
  'ui.localized.address_input.ontario': 'Ontario',
  'ui.address_input.postal_code_placeholder': 'A1A 1A1',
  'ui.localized.address_input.postal_zip_code': 'Código postal',
  'ui.localized.address_input.prince_edward_island':
    'Isla del Príncipe Eduardo',
  'ui.localized.address_input.province_state': 'Provincia/Estado',
  'ui.localized.address_input.quebec': 'Quebec',
  'ui.localized.address_input.saskatchewan': 'Saskatchewan',
  'ui.localized.address_input.select': 'Seleccionar...',
  'ui.localized.address_input.street_address': 'Dirección',
  'ui.address_input.street_placeholder': 'Calle Mayor, 123',
  'ui.localized.address_input.texas': 'Texas',
  'ui.localized.address_input.united_states': 'Estados Unidos',
  'ui.localized.address_input.washington': 'Washington',
  'ui.localized.address_input.yukon': 'Yukón',
  'ui.admin_shell.close': 'Cerrar',
  'ui.admin_shell.close_menu': 'Cerrar menú',
  'ui.admin_shell.close_panel': 'Cerrar {label}',
  'ui.admin_shell.close_shortcuts': 'Cerrar atajos',
  'ui.admin_shell.close_sidebar': 'Cerrar barra lateral',
  'ui.admin_shell.close_tools': 'Cerrar herramientas',
  'ui.admin_shell.collapse_panel': 'Contraer {panel}',
  'ui.admin_shell.collapse_sidebar': 'Contraer barra lateral',
  'ui.admin_shell.expand_panel': 'Expandir {panel}',
  'ui.admin_shell.expand_sidebar': 'Expandir barra lateral',
  'ui.admin_shell.focus_tools': 'Enfocar herramientas',
  'ui.admin_shell.home': 'Inicio',
  'ui.admin_shell.menu': 'Menú',
  'ui.admin_shell.no_app_panel': 'Sin panel de aplicación',
  'ui.admin_shell.no_focus_tools': 'Sin herramientas de enfoque',
  'ui.admin_shell.no_system_panel': 'Sin panel del sistema',
  'ui.admin_shell.open_panel': 'Abrir {label}',
  'ui.admin_shell.panel': 'Panel',
  'ui.admin_shell.resize_panel': 'Cambiar tamaño de {label}',
  'ui.admin_shell.shell_shortcuts': 'Atajos de la interfaz',
  'ui.admin_shell.shortcuts': 'Atajos',
  'ui.admin_shell.tools': 'Herramientas',
  'ui.app_scope_panel.app_scope': 'Ámbito de la aplicación',
  'ui.app_shell.account_item': 'Menú de cuenta',
  'ui.app_shell.account_settings': 'Configuración',
  'ui.app_shell.brand_item': 'Título de la aplicación',
  'ui.app_shell.color_scheme_dark': 'Modo oscuro',
  'ui.app_shell.color_scheme_item': 'Esquema de color',
  'ui.app_shell.color_scheme_to_dark': 'Cambiar al modo oscuro',
  'ui.app_shell.color_scheme_to_light': 'Cambiar al modo claro',
  'ui.app_shell.command_palette_item': 'Buscar',
  'ui.app_shell.navigation': 'Navegación de la aplicación',
  'ui.app_shell.panel_toggle': 'Panel',
  'ui.app_shell.settings_link': 'Configuración de la interfaz',
  'ui.app_shell.slot_content': 'Contenido de {slot}',
  'ui.app_shell.theme_dark': 'Oscuro',
  'ui.app_shell.theme_item': 'Tema: {mode}',
  'ui.app_shell.theme_light': 'Claro',
  'ui.audit.behalf': 'En nombre de {actor}',
  'ui.audit.change': '{field}: {before} → {after}',
  'ui.audit.empty': 'Sin entradas de auditoría.',
  'ui.audit.filter': 'Aplicar filtros',
  'ui.audit.from': 'Desde la fecha',
  'ui.audit.history': 'Historial del registro',
  'ui.audit.list': 'Registro de auditoría',
  'ui.audit.loading': 'Cargando entradas de auditoría…',
  'ui.audit.person': 'ID de persona',
  'ui.audit.reason': 'Motivo: {reason}',
  'ui.audit.record': 'ID del registro',
  'ui.audit.to': 'Hasta la fecha',
  'ui.board.cancel': 'Se canceló el movimiento de {card}.',
  'ui.board.collapse_column': 'Contraer {label}',
  'ui.board.column': '{label}, {count} tarjetas',
  'ui.board.drop':
    'Se movió {card} a {column}, posición {position} de {count}.',
  'ui.board.empty_column': 'Sin tarjetas en {column}.',
  'ui.board.expand_column': 'Expandir {label}',
  'ui.board.label': 'Tablero',
  'ui.board.move_failed': 'No se pudo mover {card}. Se restauró el tablero.',
  'ui.board.pickup':
    'Se seleccionó {card}. Destinos disponibles: {destinations}. Usa las flechas para elegir una posición y Espacio o Intro para soltar.',
  'ui.board.position': '{card}, posición {position} de {count} en {column}.',
  'ui.board.unavailable_column': '{column} no está disponible.',
  'ui.localized.breadcrumbs.breadcrumb': 'Ruta de navegación',
  'ui.command_palette.empty': 'Sin resultados para «{query}».',
  'ui.command_palette.hint_close': 'para cerrar',
  'ui.command_palette.hint_move': 'para mover',
  'ui.command_palette.hint_select': 'para seleccionar',
  'ui.command_palette.input_label': 'Buscar o ejecutar un comando',
  'ui.command_palette.nothing': 'Aún no hay nada que mostrar.',
  'ui.command_palette.partial': 'No se pudieron cargar algunos resultados.',
  'ui.command_palette.placeholder': 'Buscar o ejecutar un comando',
  'ui.command_palette.results': 'Resultados',
  'ui.command_palette.searching': 'Buscando',
  'ui.command_palette.status_many':
    '{count} resultados. Usa las flechas arriba y abajo para elegir e Intro para seleccionar.',
  'ui.command_palette.status_one':
    '1 resultado. Usa las flechas arriba y abajo para elegir e Intro para seleccionar.',
  'ui.command_palette.title': 'Paleta de comandos',
  'ui.command_palette.trigger': 'Buscar',
  'ui.command_palette.unavailable': 'No disponible',
  'ui.localized.command_palette_dialog.esc': 'Esc',
  'ui.connect_ai.api': 'Clave de API',
  'ui.connect_ai.ollama_saved': 'Ollama está configurado en este equipo.',
  'ui.connect_ai.api_saved': 'Hay una clave de API configurada.',
  'ui.connect_ai.cancel_sign_in': 'Cancelar inicio de sesión',
  'ui.connect_ai.cancel_unavailable':
    'Esta versión aún no permite cancelar el inicio de sesión. Cierra la página de acceso y deja que caduque el enlace, o termina de iniciar sesión.',
  'ui.connect_ai.chatgpt': 'ChatGPT',
  'ui.connect_ai.chatgpt_signed_in': 'Sesión iniciada.',
  'ui.connect_ai.claude': 'Claude Code',
  'ui.connect_ai.cli_invocation':
    'Esta versión de la herramienta no admite las opciones de seguridad que necesita esta aplicación. Actualízala y comprueba de nuevo.',
  'ui.connect_ai.codex': 'Codex',
  'ui.connect_ai.compact_advanced': 'Toda la configuración de IA',
  'ui.connect_ai.compact_install_context':
    'para {tool} (se abre en una pestaña nueva)',
  'ui.connect_ai.compact_legal_after': ', con tu propia cuenta de OpenAI.',
  'ui.connect_ai.compact_legal_before':
    'Inicias sesión en la página de OpenAI, así que esta aplicación nunca ve tu contraseña. Este inicio de sesión es una',
  'ui.connect_ai.compact_loading':
    'Buscando la IA que puedes usar en este equipo…',
  'ui.connect_ai.compact_preview':
    'versión preliminar para aplicaciones de código abierto',
  'ui.connect_ai.error':
    'No se pudo conectar la IA. Comprueba tu conexión y vuelve a intentarlo.',
  'ui.connect_ai.expiry': 'Este enlace de acceso caduca en diez minutos.',
  'ui.localized.connect_ai.finish_signing_in_with_chatgpt_in_your_browser_this_page_updates_when_you_are_done':
    'Termina de iniciar sesión con ChatGPT en tu navegador. Esta página se actualizará cuando termines.',
  'ui.connect_ai.in_use': 'En uso',
  'ui.connect_ai.stop': 'Dejar de usar',
  'ui.connect_ai.stopped':
    'El asistente está apagado. Elige una IA para volver a encenderlo.',
  'ui.connect_ai.stop_builtin':
    'Apaga el asistente hasta que elijas una IA. No se elimina nada de tu Mac.',
  'ui.connect_ai.stop_chatgpt':
    'Apaga el asistente hasta que elijas una IA. Tu sesión de ChatGPT sigue iniciada.',
  'ui.connect_ai.stop_local':
    'Apaga el asistente hasta que elijas una IA. Los modelos descargados y las demás aplicaciones de esta computadora quedan como están.',
  'ui.connect_ai.stop_key':
    'Apaga el asistente hasta que elijas una IA. Tu clave guardada se conserva.',
  'ui.connect_ai.stop_tools':
    'Apaga el asistente hasta que elijas una IA. La herramienta sigue instalada y con la sesión iniciada.',
  'ui.localized.connect_ai.invalid_sign_in_url':
    'URL de inicio de sesión no válida.',
  'ui.connect_ai.legal':
    'Inicias sesión como lo exige quien hace la herramienta, con tu propia cuenta. Esta aplicación nunca ve tu contraseña.',
  'ui.connect_ai.missing': 'No está instalado en este equipo.',
  'ui.connect_ai.model': 'Modelo',
  'ui.localized.connect_ai.model_saved': 'Modelo guardado.',
  'ui.connect_ai.new_tab': '(se abre en una pestaña nueva)',
  'ui.connect_ai.simple_chatgpt': 'Continuar con ChatGPT',
  'ui.connect_ai.managed_title': 'Descargar un modelo local',
  'ui.connect_ai.managed_checking':
    'Comprobando la disponibilidad del modelo local…',
  'ui.connect_ai.managed_desktop_required':
    'Abre la aplicación de escritorio para descargar un modelo.',
  'ui.connect_ai.managed_qualification_required':
    'Aún no está disponible en este equipo.',
  'ui.connect_ai.managed_unavailable':
    'Ahora mismo no se puede descargar un modelo en este equipo. Puedes elegir otra IA.',
  'ui.connect_ai.managed_planned':
    'Está previsto ofrecer {model} ({size}), pero aún no se puede descargar.',
  'ui.connect_ai.managed_license': 'Licencia del modelo: {license}.',
  'ui.connect_ai.managed_accept': 'Acepto la licencia del modelo',
  'ui.connect_ai.managed_download': 'Descargar modelo',
  'ui.connect_ai.managed_retry': 'Reintentar la descarga',
  'ui.connect_ai.managed_downloading':
    'Descargando los archivos del modelo. La aplicación los verifica antes de que el modelo esté listo.',
  'ui.connect_ai.managed_progress': 'Progreso de la descarga del modelo',
  'ui.connect_ai.managed_bytes': '{downloaded} de {total} descargados',
  'ui.connect_ai.managed_cancel': 'Cancelar descarga',
  'ui.connect_ai.managed_cancelled': 'Descarga cancelada.',
  'ui.connect_ai.managed_failed':
    'La descarga o la verificación falló. Puedes reintentar la descarga.',
  'ui.connect_ai.managed_disk':
    'No hay suficiente espacio para este modelo. Libera espacio y comprueba de nuevo.',
  'ui.connect_ai.managed_ready':
    'Descarga verificada. El modelo está listo para usar.',
  'ui.connect_ai.managed_use': 'Usar este modelo local',
  'ui.connect_ai.managed_connected': 'Modelo local conectado.',
  'ui.connect_ai.managed_read_failed':
    'No se pudo comprobar el modelo local. Inténtalo de nuevo.',
  'ui.connect_ai.managed_action_failed':
    'No se pudo completar la acción. Comprueba el estado del modelo local y vuelve a intentarlo.',
  'ui.connect_ai.chatgpt_card_note':
    'Usa tu propio plan de ChatGPT. Lo que preguntes, y los datos de la aplicación necesarios para responder, salen de este equipo y van a OpenAI.',
  'ui.connect_ai.key_card_note':
    'Usa una clave de una empresa de IA que pagas tú. Lo que preguntes, y los datos de la aplicación necesarios para responder, salen de este equipo y van a esa empresa.',
  'ui.connect_ai.local_server_note': 'En ejecución en {address}.',
  'ui.connect_ai.managed_stays_local':
    'Se ejecuta en este equipo. Tus datos se quedan aquí.',
  'ui.connect_ai.managed_download_size': 'Descarga: {download}.',
  'ui.connect_ai.managed_space': 'Descarga: {download}. Tienes {free} libres.',
  'ui.connect_ai.managed_space_unpacked':
    'Descarga: {download}. Necesita {disk} de espacio libre; tienes {free}.',
  'ui.connect_ai.managed_smaller': 'Modelo más pequeño',
  'ui.connect_ai.managed_larger': 'Modelo más grande',
  'ui.connect_ai.managed_contents': 'Se descargan los archivos del modelo.',
  'ui.connect_ai.managed_contents_runtime':
    'Se descargan el modelo y el programa que lo ejecuta, {runtime} ({size}). El tamaño de la descarga incluye ambos.',
  'ui.connect_ai.managed_read_license': 'Leer la licencia {license}',
  'ui.connect_ai.managed_read_page': 'Abrir la página que indica la licencia',
  'ui.connect_ai.managed_models': 'Modelos',
  'ui.connect_ai.managed_fits':
    'Se puede ejecutar en este equipo: necesita {memory} de memoria; tiene {total}.',
  'ui.connect_ai.managed_reason_memory':
    'Demasiado grande para este equipo: necesita unos {memory} de memoria; tiene {total}.',
  'ui.connect_ai.managed_fit_comfortable':
    'Cabe con holgura: necesita unos {memory} de memoria; este equipo tiene {total}.',
  'ui.connect_ai.managed_fit_tight':
    'Irá justo: necesita unos {memory} de memoria; este equipo tiene {total}. Otras aplicaciones pueden ir más lentas mientras se ejecuta.',
  'ui.connect_ai.managed_grade_strong':
    'Nota Fuerte: hace cambios como una IA en línea.',
  'ui.connect_ai.managed_grade_good':
    'Nota Buena: añade y edita registros por sí mismo y pregunta antes de algo mayor.',
  'ui.connect_ai.managed_grade_basic':
    'Nota Básica: puede hacerlo todo y pregunta antes de cada cambio.',
  'ui.connect_ai.managed_grade_none':
    'Aún sin nota: puede hacerlo todo y pregunta antes de cada cambio.',
  'ui.connect_ai.managed_fit_verified': 'Probado en este tipo de equipo.',
  'ui.connect_ai.managed_runtime_license': 'Licencia de {runtime}: {license}.',
  'ui.connect_ai.managed_accept_both': 'Acepto ambas licencias',
  'ui.connect_ai.managed_runtime_downloading':
    'Primero se descarga el software que ejecuta el modelo.',
  'ui.connect_ai.managed_reason_platform':
    'El hardware o el sistema de este equipo no es compatible.',
  'ui.connect_ai.managed_reason_unavailable':
    'No está disponible en este equipo por ahora.',
  'ui.connect_ai.managed_reason_memory_busy':
    'No hay suficiente memoria libre en este momento. Cierra algunas aplicaciones y comprueba de nuevo.',
  'ui.connect_ai.managed_reason_memory_unreadable':
    'No se pudo comprobar la memoria libre de este equipo. Vuelve a comprobarlo en un momento.',
  'ui.connect_ai.managed_reason_runtime':
    'Falta el software que ejecuta el modelo o no se pudo verificar.',
  'ui.connect_ai.managed_none_fit':
    'Ningún modelo es adecuado para este equipo por ahora.',
  'ui.connect_ai.managed_none_usable':
    'Ningún modelo local puede ejecutarse en este equipo por ahora.',
  'ui.connect_ai.managed_verifying':
    'Comprobando los archivos descargados. Puede tardar un minuto.',
  'ui.connect_ai.managed_verify_progress':
    'Progreso de la verificación del modelo',
  'ui.connect_ai.managed_interrupted':
    'La descarga se interrumpió. Reanúdala para continuar donde se detuvo.',
  'ui.connect_ai.managed_resume': 'Reanudar la descarga',
  'ui.connect_ai.managed_busy':
    'Ya se está descargando otro modelo. Espera a que termine o cancélalo y vuelve a intentarlo.',
  'ui.connect_ai.managed_other_downloading':
    'Se está descargando otro modelo. Espera a que termine o cancélalo antes.',
  'ui.connect_ai.managed_badge_unavailable': 'No disponible',
  'ui.connect_ai.simple_use_key': 'Usar una clave de API',
  'ui.connect_ai.simple_using': 'Usando {server}.',
  'ui.connect_ai.simple_connected': 'Conectado',
  'ui.connect_ai.simple_change': 'Cambiar',
  'ui.connect_ai.open_sign_in': 'Abrir la página de acceso de ChatGPT',
  'ui.localized.connect_ai.open_the_chatgpt_sign_in_page_below_this_page_updates_when_you_are_done':
    'Abre la página de acceso de ChatGPT a continuación. Esta página se actualizará cuando termines.',
  'ui.localized.connect_ai.opening_chatgpt_in_your_browser':
    'Abriendo ChatGPT en tu navegador…',
  'ui.connect_ai.options': 'Tu IA',
  'ui.connect_ai.ready': 'El asistente está listo.',
  'ui.connect_ai.ready_version': 'Listo en esta aplicación, versión {version}.',
  'ui.connect_ai.recommended_model': 'Modelo recomendado',
  'ui.connect_ai.retry': 'Comprobar de nuevo',
  'ui.connect_ai.runtime_unavailable':
    'Esta herramienta no puede iniciarse en esta aplicación. Comprueba que ella y Node estén instalados y prueba de nuevo.',
  'ui.connect_ai.save_key': 'Guardar una clave de API',
  'ui.connect_ai.sign_in': 'Iniciar sesión con {tool}',
  'ui.connect_ai.sign_in_error':
    'No se completó el inicio de sesión. Vuelve a intentarlo.',
  'ui.localized.connect_ai.sign_in_with_chatgpt_did_not_finish_try_again':
    'No se completó el inicio de sesión con ChatGPT. Vuelve a intentarlo.',
  'ui.connect_ai.sign_out': 'Cerrar sesión de ChatGPT',
  'ui.connect_ai.signed_in': 'Listo en esta aplicación.',
  'ui.connect_ai.signed_out': 'Instalado, sin sesión iniciada.',
  'ui.localized.connect_ai.signed_out_of_chatgpt':
    'Se cerró la sesión de ChatGPT.',
  'ui.connect_ai.back': 'Atrás',
  'ui.connect_ai.something_else': 'O usa otra opción:',
  'ui.connect_ai.choice_builtin': 'Usar la IA integrada en este Mac',
  'ui.connect_ai.choice_builtin_line':
    'Sirve para preguntas cortas. Lo que preguntes se queda en este Mac.',
  'ui.connect_ai.choice_chatgpt_line': 'Usa el plan de ChatGPT que ya tienes.',
  'ui.connect_ai.choice_local': 'Usar un modelo en este equipo',
  'ui.connect_ai.choice_local_line':
    'Descarga uno y lo que preguntes se queda en este equipo.',
  'ui.connect_ai.choice_local_found':
    'Se encontró {servers}. Lo que preguntes se queda en este equipo.',
  'ui.connect_ai.choice_local_downloading': 'Se está descargando un modelo.',
  'ui.connect_ai.choice_local_setup':
    'Usa {server}, una aplicación gratuita aparte. Lo que preguntas se queda en este equipo.',
  'ui.connect_ai.local_setup':
    'Esta aplicación no puede descargar un modelo para este equipo. Puede usar uno que funcione en {server}, una aplicación gratuita aparte.',
  'ui.connect_ai.local_setup_steps':
    'Instala {server}, descarga un modelo en ella y déjala abierta. Después vuelve aquí y comprueba de nuevo.',
  'ui.connect_ai.local_setup_get': 'Obtener {server}',
  'ui.connect_ai.choice_key': 'Tengo una clave de API',
  'ui.connect_ai.choice_key_line':
    'Usa una cuenta que pagas en una empresa de IA.',
  'ui.connect_ai.choice_tools': 'Usar {tools} en su lugar',
  'ui.connect_ai.builtin_name': 'La IA integrada en este Mac',
  'ui.connect_ai.builtin_note':
    'Viene con macOS, así que no hay que descargar nada. Lo que preguntes se queda en este Mac.',
  'ui.connect_ai.builtin_use': 'Usar la IA de este Mac',
  'ui.connect_ai.key_service': '¿De quién es la clave?',
  'ui.connect_ai.key_choose': 'Elige un servicio',
  'ui.connect_ai.key_other': 'Otro (compatible con OpenAI)',
  'ui.connect_ai.key_stored':
    'Esta aplicación guarda tu clave y solo la envía a este servicio.',
  'ui.connect_ai.key_address': 'Dirección del servicio (URL)',
  'ui.connect_ai.key_address_needed':
    'Abre Más opciones y escribe la dirección de tu servicio.',
  'ui.connect_ai.key_denied': 'No puedes cambiar este ajuste.',
  'ui.connect_ai.key_service_needed': 'Elige de quién es la clave.',
  'ui.connect_ai.key_needed':
    'Escribe una clave de API de este servicio. La que está guardada es de otro servicio.',
  'ui.connect_ai.key_address_invalid':
    'Revisa la dirección del servicio. Se parece a https://example.com/v1. Después, vuelve a escribir tu clave.',
  'ui.connect_ai.key_address_insecure':
    'La dirección del servicio debe empezar por https:// para que nadie pueda leer tu clave en el camino. Corrígela y vuelve a escribir tu clave.',
  'ui.connect_ai.key_model_needed':
    'Este servicio necesita un modelo. Escribe su nombre y vuelve a escribir tu clave.',
  'ui.connect_ai.key_model_invalid':
    'Revisa el nombre del modelo. No lleva espacios. Después, vuelve a escribir tu clave.',
  'ui.connect_ai.key_model_unlisted':
    'Este servicio no mostró sus modelos. Escribe el nombre de uno y vuelve a escribir tu clave.',
  'ui.connect_ai.key_refused':
    'Este servicio no aceptó tu clave, así que nada ha cambiado. Revisa la clave y vuelve a escribirla.',
  'ui.connect_ai.key_model_title': 'Elige un modelo',
  'ui.connect_ai.key_model_note':
    'Estos son los modelos que ofrece este servicio. Tu clave se guarda cuando eliges uno. Puedes elegir otro más adelante.',
  'ui.connect_ai.key_model_label': '¿Qué modelo debe responder?',
  'ui.connect_ai.key_model_use': 'Usar este modelo',
  'ui.connect_ai.key_model_back': 'Volver a tu clave',
  'ui.connect_ai.key_not_saved':
    'Tu clave no se guardó y nada ha cambiado. Vuelve a escribirla para intentarlo otra vez.',
  'ui.connect_ai.key_no_answer':
    'La aplicación no respondió, así que puede que tu clave no se haya guardado. Revisa tu conexión y vuelve a escribirla.',
  'ui.connect_ai.key_not_ready':
    'Tu clave se guardó, pero esta IA no está lista. Revisa el servicio, la dirección y el modelo.',
  'ui.connect_ai.builtin_limits':
    'Sirve para preguntas cortas. No puede ver ni cambiar nada en esta aplicación por ti, ni trabajar con documentos largos.',
  'ui.connect_ai.builtin_off':
    'Para usar la IA integrada en este Mac, activa Apple Intelligence en Ajustes del Sistema.',
  'ui.connect_ai.builtin_preparing':
    'Para usar la IA integrada en este Mac, espera a que Apple Intelligence termine de prepararse en Ajustes del Sistema.',
  'ui.connect_ai.builtin_lost':
    'Elegiste la IA integrada en este Mac, pero ahora mismo no está disponible.',
  'ui.connect_ai.local_name': 'Un modelo en este equipo',
  'ui.connect_ai.key_name': 'Tu clave de API',
  'ui.connect_ai.servers_title': 'Ya en marcha en este equipo',
  'ui.connect_ai.tools_title': 'Usar una herramienta que ya tienes',
  'ui.connect_ai.tools_note':
    'Instalada en este equipo. Lo que preguntes, y los datos de la aplicación necesarios para responder, salen de este equipo y van a la empresa que hace la herramienta.',
  'ui.connect_ai.title': 'Conectar IA',
  'ui.connect_ai.tool_host_policy':
    'Esta versión de Codex no funciona con esta aplicación. Actualiza Codex y comprueba de nuevo.',
  'ui.connect_ai.unknown': 'Instalado, pero no respondió.',
  'ui.connect_ai.unusable':
    'Instalado, pero no se puede usar en esta aplicación.',
  'ui.connect_ai.cli_unavailable':
    '{tool} no está disponible en esta aplicación. Elige otra IA para continuar.',
  'ui.connect_ai.use': 'Usar mi {tool}',
  'ui.connect_ai.use_key': 'Usar mi clave de API',
  'ui.localized.connect_ai.using_chatgpt': 'Usando ChatGPT.',
  'ui.localized.connect_ai.using_your_api_key': 'Usando tu clave de API.',
  'ui.connect_ai.waiting': 'Esperando el inicio de sesión…',
  'ui.connect_ai.working_directory':
    'Esta herramienta necesita una carpeta temporal en la que pueda escribir. Revisa los permisos de la aplicación y comprueba de nuevo.',
  'ui.cookbook.assistant': 'Asistente',
  'ui.cookbook.menu_entries': 'Entradas del menú',
  'ui.cookbook.section_not_found': 'Sección no encontrada',
  'ui.cookbook.section_not_found_hint':
    'Esta sección no está en tu aplicación.',
  'ui.localized.date_range_input.could_not_parse_date_range':
    'No se pudo interpretar el intervalo de fechas',
  'ui.localized.date_range_input.could_not_start_voice_input':
    'No se pudo iniciar la entrada de voz',
  'ui.localized.date_range_input.end': 'Fin',
  'ui.date_range_input.end_after_start':
    'La fecha de fin debe ser posterior a la de inicio',
  'ui.localized.date_range_input.end_date': 'Fecha de fin',
  'ui.localized.date_range_input.failed_to_parse_date_range':
    'No se pudo interpretar el intervalo de fechas',
  'ui.date_range_input.mic_aria_label':
    'Mantén pulsado para dictar un intervalo de fechas',
  'ui.localized.date_range_input.no_speech_detected_try_saying_from_january_15th_to_march_30th':
    'No se detectó voz. Prueba a decir «from January 15th to March 30th»',
  'ui.date_range_input.parsing': 'Interpretando fechas...',
  'ui.localized.date_range_input.recording_say_from_start_to_end':
    'Grabando... di «from [start] to [end]»',
  'ui.localized.date_range_input.say_from_start_to_end':
    'Di «from [start] to [end]»',
  'ui.localized.date_range_input.start': 'Inicio',
  'ui.localized.date_range_input.start_date': 'Fecha de inicio',
  'ui.localized.date_time_input.could_not_parse_date_from_speech':
    'No se pudo interpretar la fecha dictada',
  'ui.localized.date_time_input.could_not_start_voice_input':
    'No se pudo iniciar la entrada de voz',
  'ui.localized.date_time_input.date': 'Fecha',
  'ui.localized.date_time_input.date_and_time': 'Fecha y hora',
  'ui.localized.date_time_input.e_g_march_15_1990': 'p. ej., «March 15, 1990»',
  'ui.localized.date_time_input.e_g_next_tuesday_at_3pm':
    'p. ej., «next Tuesday at 3pm»',
  'ui.localized.date_time_input.failed_to_parse_date':
    'No se pudo interpretar la fecha',
  'ui.localized.date_time_input.invalid_date': 'Fecha no válida',
  'ui.date_time_input.mic_aria_label': 'Mantén pulsado para hablar',
  'ui.localized.date_time_input.no_speech_detected_hold_longer_and_speak_clearly':
    'No se detectó voz. Mantén pulsado más tiempo y habla con claridad.',
  'ui.date_time_input.parsing': 'Interpretando fecha...',
  'ui.localized.date_time_input.recording': 'Grabando...',
  'ui.dock_toggles.set_up': 'Configurar {label}',
  'ui.localized.download_progress.loading': 'Cargando...',
  'ui.localized.file_upload.drag_and_drop_files_here':
    'Arrastra y suelta archivos aquí',
  'ui.file_upload.exceeds_max_size':
    'Archivos que superan el tamaño máximo de {size}: {count}',
  'ui.localized.file_upload.or_click_to_browse': 'o haz clic para buscar',
  'ui.file_upload.rejected_type':
    'Cantidad de archivos rechazados: {count}. Tipo no permitido',
  'ui.file_upload.remove_file': 'Eliminar {name}',
  'ui.file_upload.required': 'Selecciona un archivo para subir',
  'ui.localized.form.could_not_start_voice_input_check_microphone_permissions':
    'No se pudo iniciar la entrada de voz. Comprueba los permisos del micrófono.',
  'ui.localized.form.dumb': 'Básico',
  'ui.localized.form.extracting': 'Extrayendo...',
  'ui.localized.form.failed_to_extract_fields':
    'No se pudieron extraer los campos',
  'ui.form.listening_button': 'Escuchando... (di «done» para terminar)',
  'ui.form.proposed_one': '{count} cambio propuesto espera su revisión.',
  'ui.form.proposed_other': '{count} cambios propuestos esperan su revisión.',
  'ui.form.listening_status': 'Escuchando. Di «done» para terminar.',
  'ui.localized.form.microphone_access_failed': 'Falló el acceso al micrófono',
  'ui.localized.form.microphone_monitoring_unavailable':
    'La supervisión del micrófono no está disponible',
  'ui.localized.form.no_reviewable_changes_provided':
    'No se proporcionaron cambios para revisar',
  'ui.localized.form.no_submit_handler_configured':
    'No se configuró un controlador de envío',
  'ui.form.speak_all_fields': 'Dictar todos los campos',
  'ui.localized.form.submitted_successfully': 'Enviado correctamente',
  'ui.localized.form.validation_failed': 'Falló la validación',
  'ui.form.you_said': 'Has dicho:',
  'ui.localized.form_mic_button.click_to_speak': 'Haz clic para hablar',
  'ui.localized.form_mic_button.stop_listening': 'Dejar de escuchar',
  'ui.form_mic_button.tooltip':
    'Habla para rellenar todos los campos. Haz clic de nuevo para detener.',
  'ui.localized.form_scope.no_reviewable_changes_provided':
    'No se proporcionaron cambios para revisar',
  'ui.localized.form_scope.proposed_changes_are_waiting_for_the_person_to_review_and_apply_them_nothing_was_saved_or_submitted':
    'Los cambios propuestos esperan a que la persona los revise y aplique. No se guardó ni envió nada.',
  'ui.hotkey_input.capture_title': 'Pulsa una tecla para capturarla',
  'ui.hotkey_input.conflicts_with': 'En conflicto con',
  'ui.importExport.check.column': 'Columna',
  'ui.importExport.check.field': 'Campo',
  'ui.importExport.check.heading': 'Comprobar antes de importar',
  'ui.importExport.check.line': 'Línea',
  'ui.importExport.check.mappingFixed':
    'Corrige la asignación de columnas de arriba para continuar.',
  'ui.importExport.check.noWrite':
    'No se guarda nada hasta que pulses Importar.',
  'ui.importExport.check.nothing': 'No hay filas listas para importar.',
  'ui.importExport.check.preview': 'Vista previa de las primeras {count} filas',
  'ui.importExport.check.problem': 'Problema',
  'ui.importExport.check.problems': 'Problemas',
  'ui.importExport.check.rowStatus.bad': 'Problema',
  'ui.importExport.check.rowStatus.ok': 'Listo',
  'ui.importExport.check.status': 'Estado',
  'ui.importExport.check.summary':
    '{valid} de {total} filas están listas; {invalid} tienen problemas.',
  'ui.importExport.check.truncated':
    'Solo se muestran los primeros problemas; el informe de errores tiene el mismo límite.',
  'ui.importExport.check.value': 'Valor',
  'ui.importExport.delimiter.comma': 'coma',
  'ui.importExport.delimiter.pipe': 'barra vertical',
  'ui.importExport.delimiter.semicolon': 'punto y coma',
  'ui.importExport.delimiter.tab': 'tabulador',
  'ui.importExport.export.all': 'Seleccionar todo',
  'ui.importExport.export.columns': 'Columnas para exportar',
  'ui.importExport.export.done':
    'Se exportaron {rows} filas y {columns} columnas a {filename}.',
  'ui.importExport.export.failed': 'Falló la exportación: {reason}',
  'ui.importExport.export.format': 'Formato',
  'ui.importExport.export.formatCsv': 'CSV (separado por comas)',
  'ui.importExport.export.formatTsv': 'TSV (separado por tabuladores)',
  'ui.importExport.export.header': 'Incluir una fila de encabezado',
  'ui.importExport.export.headerLabel': 'Etiquetas legibles',
  'ui.importExport.export.headerName':
    'Nombres de campos (permiten volver a importar)',
  'ui.importExport.export.headerStyle': 'Texto del encabezado',
  'ui.importExport.export.heading': 'Elegir columnas',
  'ui.importExport.export.limit':
    'La colección tiene más de {limit} filas; reduce la selección antes de exportar.',
  'ui.importExport.export.loading': 'Cargando filas…',
  'ui.importExport.export.noColumns': 'Selecciona al menos una columna.',
  'ui.importExport.export.none': 'Borrar',
  'ui.importExport.export.run': 'Exportar {count} columnas',
  'ui.importExport.export.unavailable':
    'La exportación no está disponible aquí.',
  'ui.importExport.import.empty': 'El archivo está vacío.',
  'ui.importExport.import.file': 'Archivo de hoja de cálculo',
  'ui.importExport.import.fileDescription':
    'Suelta un archivo CSV o TSV aquí, o búscalo. Guarda primero la hoja de cálculo como CSV.',
  'ui.importExport.import.parsed':
    '{name}: {rows} filas, {columns} columnas, separadas por {delimiter}.',
  'ui.importExport.import.readFailed': 'No se pudo leer el archivo.',
  'ui.importExport.import.reading': 'Leyendo {name}…',
  'ui.importExport.import.tooLarge':
    '{name} ocupa {size} MB; el límite es {limit} MB.',
  'ui.importExport.import.tooManyRows':
    'El archivo tiene más de {limit} filas. Divídelo e impórtalo por partes.',
  'ui.importExport.import.unavailable':
    'La importación no está disponible aquí.',
  'ui.importExport.import.unterminatedQuote':
    'Una celda entre comillas que empieza en la línea {line} no se cierra nunca.',
  'ui.importExport.issue.duplicate-mapping':
    'Más de una columna está asignada a este campo.',
  'ui.importExport.issue.duplicate-value':
    'Este valor repite una fila anterior.',
  'ui.importExport.issue.extra-cells':
    'La fila tiene más celdas que el encabezado.',
  'ui.importExport.issue.import-failed': 'El servidor rechazó esta fila.',
  'ui.importExport.issue.invalid-boolean':
    'Se esperaba true/false, yes/no o 1/0.',
  'ui.importExport.issue.invalid-datetime':
    'Se esperaba una fecha o fecha y hora ISO 8601 (YYYY-MM-DD o YYYY-MM-DDThh:mm:ss).',
  'ui.importExport.issue.invalid-decimal': 'Se esperaba un número.',
  'ui.importExport.issue.invalid-email':
    'Se esperaba una dirección de correo electrónico.',
  'ui.importExport.issue.invalid-enum': 'No es uno de los valores permitidos.',
  'ui.importExport.issue.invalid-integer': 'Se esperaba un número entero.',
  'ui.importExport.issue.invalid-json': 'Se esperaba JSON válido.',
  'ui.importExport.issue.invalid-reference': 'Se esperaba un ID sin espacios.',
  'ui.importExport.issue.invalid-url': 'Se esperaba una URL http(s).',
  'ui.importExport.issue.out-of-range':
    'El número está fuera del intervalo admitido.',
  'ui.importExport.issue.required': 'Se requiere un valor.',
  'ui.importExport.issue.unmapped-required':
    'Este campo obligatorio no tiene ninguna columna asignada.',
  'ui.importExport.label': 'Importar y exportar',
  'ui.importExport.map.column': 'Columna del archivo',
  'ui.importExport.map.heading': 'Asignar columnas',
  'ui.importExport.map.help':
    'Relaciona cada columna del archivo con un campo. Se ignoran las columnas con «No importar».',
  'ui.importExport.map.ignore': 'No importar',
  'ui.importExport.map.required': '{label} (obligatorio)',
  'ui.importExport.map.reset': 'Volver a detectar columnas',
  'ui.importExport.map.sample': 'Primer valor',
  'ui.importExport.map.select': 'Campo para la columna {column}',
  'ui.importExport.map.target': 'Campo',
  'ui.importExport.mode': 'Elegir importación o exportación',
  'ui.importExport.run.aborted':
    'Detenido. No se intentaron {remaining} filas.',
  'ui.importExport.run.again': 'Importar otro archivo',
  'ui.importExport.run.cancel': 'Detener importación',
  'ui.importExport.run.done': 'Se importaron {created} de {attempted} filas.',
  'ui.importExport.run.failed': 'El servidor rechazó {count} filas.',
  'ui.importExport.run.import': 'Importar {count} filas',
  'ui.importExport.run.progress': 'Se importaron {done} de {total}…',
  'ui.importExport.run.report': 'Descargar informe de errores',
  'ui.importExport.tab.export': 'Exportar',
  'ui.importExport.tab.import': 'Importar',
  'ui.layout_edit.announce_off': 'Edición del diseño desactivada.',
  'ui.layout_edit.announce_on':
    'Edición del diseño activada. Arrastra elementos entre zonas, o enfoca un asa, pulsa Espacio y usa las flechas.',
  'ui.layout_edit.edit_section': 'Editar sección {label}',
  'ui.layout_edit.hide_last_region':
    'No se puede ocultar {region}: debe quedar al menos una región visible',
  'ui.layout_edit.hide_region': 'Ocultar {region}',
  'ui.layout_edit.region_hidden': '{region} · oculta',
  'ui.layout_edit.section_options': 'Opciones de la sección {label}',
  'ui.layout_edit.show_region': 'Mostrar {region}',
  'ui.layout_edit.toggle': 'Editar diseño',
  'ui.layout_edit.zone': '{region} · {slot}',
  'ui.mcp_apps.connecting': 'Conectando con el anfitrión…',
  'ui.mcp_apps.expand': 'Expandir vista',
  'ui.mcp_apps.inline_only':
    'Los controles del anfitrión no están disponibles; esta vista permanece integrada.',
  'ui.localized.measurement_input.centimeters': 'Centímetros',
  'ui.localized.measurement_input.feet': 'Pies',
  'ui.localized.measurement_input.inches': 'Pulgadas',
  'ui.localized.measurement_input.label_unit': 'Unidad de {label}',
  'ui.localized.measurement_input.meters': 'Metros',
  'ui.localized.measurement_input.millimeters': 'Milímetros',
  'ui.localized.measurement_input.unit': 'Unidad',
  'ui.measurement_input.value_at_least':
    'El valor debe ser como mínimo {min} {unit}',
  'ui.measurement_input.value_at_most':
    'El valor debe ser como máximo {max} {unit}',
  'ui.localized.measurement_input.yards': 'Yardas',
  'ui.model_status.webgpu_unavailable':
    'Este navegador no ofrece WebGPU, por lo que el modelo no puede ejecutarse aquí. La inferencia usará la ruta del servidor.',
  'ui.localized.model_status_control.downloading_model': 'Descargando modelo',
  'ui.localized.model_status_control.load_failed': 'Falló la carga',
  'ui.localized.model_status_control.load_model': 'Cargar modelo',
  'ui.localized.model_status_control.loading': 'Cargando…',
  'ui.localized.model_status_control.local_model': 'Modelo local',
  'ui.localized.model_status_control.not_available_on_this_device':
    'No disponible en este dispositivo',
  'ui.localized.model_status_control.not_loaded': 'Sin cargar',
  'ui.localized.model_status_control.ready': 'Listo',
  'ui.localized.model_status_control.retry': 'Reintentar',
  'ui.localized.model_status_control.unload': 'Descargar de memoria',
  'ui.localized.module_panel.expected': 'Se esperaba:',
  'ui.money_input.value_at_least': 'El valor debe ser como mínimo {min}',
  'ui.money_input.value_at_most': 'El valor debe ser como máximo {max}',
  'ui.localized.nav_tree.primary': 'Principal',
  'ui.notification_bell.empty': 'Sin notificaciones.',
  'ui.notification_bell.label': 'Notificaciones',
  'ui.notification_bell.live_error':
    'Las notificaciones en vivo no están disponibles.',
  'ui.notification_bell.loading': 'Cargando notificaciones',
  'ui.notification_bell.mark_all': 'Marcar todas como leídas',
  'ui.notification_bell.mark_error':
    'No se pudieron marcar las notificaciones como leídas.',
  'ui.notification_bell.mark_one': 'Marcar como leída',
  'ui.notification_bell.unavailable':
    'Las notificaciones no están disponibles.',
  'ui.notification_bell.unread': '{count} sin leer',
  'ui.number_input.value_at_least': 'El valor debe ser como mínimo {min}',
  'ui.number_input.value_at_most': 'El valor debe ser como máximo {max}',
  'ui.onboarding.add': 'Pídeme que añada algo nuevo.',
  'ui.onboarding.after': 'Listas después de aplicar',
  'ui.onboarding.ai': 'Conectar IA',
  'ui.onboarding.apply': 'Usar esta plantilla',
  'ui.onboarding.back': 'Atrás',
  'ui.onboarding.back_settings': 'Volver a Configuración',
  'ui.onboarding.before': 'Listas actuales',
  'ui.onboarding.build':
    'Puedo ayudarte a crear tu aplicación con listas y campos.',
  'ui.onboarding.cancel': 'Conservar mi aplicación actual',
  'ui.onboarding.change': 'Pídeme ayuda para hacer cambios.',
  'ui.onboarding.choose_other_ai': 'Elegir otra IA',
  'ui.onboarding.dictation_download_hint':
    'Para escribir lo que dices, macOS primero debe descargar sus archivos de voz para {language}.',
  'ui.onboarding.dictation_download': 'Descargar',
  'ui.onboarding.dictation_downloading':
    'macOS está descargando sus archivos de voz. El micrófono aparecerá aquí cuando estén listos.',
  'ui.onboarding.dictation_download_failed':
    'Los archivos de voz no se descargaron. Comprueba la conexión a Internet y vuelve a intentarlo.',
  'ui.onboarding.dictation_retry': 'Reintentar',
  'ui.onboarding.connect_prompt': 'Conecta una IA para conversar',
  'ui.onboarding.continue': 'Continuar',
  'ui.onboarding.create': 'crear registros',
  'ui.onboarding.customize': 'personalizar listas y campos',
  'ui.onboarding.delete': 'solicitar la eliminación con tu aprobación',
  'ui.onboarding.empty': 'Sin listas',
  'ui.onboarding.error':
    'No se pudo terminar. Tu progreso está guardado. Actualiza y vuelve a intentarlo.',
  'ui.onboarding.find': 'Pídeme que encuentre lo que necesitas.',
  'ui.onboarding.find_add': 'Pídeme que busque cosas o añada algo nuevo.',
  'ui.onboarding.fresh': 'Desde cero',
  'ui.onboarding.fresh_hint':
    'Una aplicación vacía que puedes crear con tu asistente.',
  'ui.onboarding.includes': 'Listas: {lists}',
  'ui.onboarding.lists': 'Puedo ayudarte a trabajar con {lists}.',
  'ui.onboarding.owner':
    'Has iniciado sesión como propietario local. No se necesita cuenta ni correo electrónico.',
  'ui.onboarding.pending':
    'Confirma la aprobación del propietario a continuación para aplicar estos cambios.',
  'ui.onboarding.prebuilt': 'Componentes prediseñados',
  'ui.onboarding.prebuilt_error':
    'No se pudo guardar la configuración. Se conserva tu elección anterior. Vuelve a intentarlo.',
  'ui.onboarding.prebuilt_hint':
    'Elige si quieres disponer de plantillas y funciones prediseñadas. Desactivar esta opción conserva tu información existente.',
  'ui.onboarding.prebuilt_off': 'Desactivado',
  'ui.onboarding.prebuilt_on': 'Activado',
  'ui.onboarding.prebuilt_toggle': 'Usar componentes prediseñados',
  'ui.onboarding.preview': 'Vista previa de {name}',
  'ui.onboarding.read': 'leer registros',
  'ui.onboarding.restart': 'Empezar de nuevo desde una plantilla',
  'ui.onboarding.restart_hint':
    'Previsualiza una plantilla antes de cambiar esta aplicación. Aplicarla requiere tu aprobación explícita como propietario.',
  'ui.onboarding.retained':
    'Se conservan los registros existentes. La navegación, los componentes habilitados y los valores predeterminados pueden cambiar. Revisa y confirma antes de aplicar.',
  'ui.onboarding.retry': 'Actualizar y reintentar',
  'ui.onboarding.review': 'Revisar tus cambios',
  'ui.onboarding.skip': 'Omitir por ahora',
  'ui.onboarding.skip_hint':
    'Puedes usar la aplicación manualmente o con un complemento. Conecta la IA cuando quieras desde Configuración.',
  'ui.onboarding.speak_replies': 'Leer las respuestas en voz alta',
  'ui.onboarding.start': 'Comenzar',
  'ui.onboarding.step': 'Paso {step} de {total}',
  'ui.onboarding.stop_speaking': 'Dejar de leer',
  'ui.onboarding.templates': 'Empezar desde',
  'ui.onboarding.templates_off':
    'Activa los componentes prediseñados en Configuración para elegir una plantilla.',
  'ui.onboarding.text_only': 'Esta IA no puede hacer cambios en la aplicación.',
  'ui.onboarding.tools': 'Acciones disponibles: {actions}.',
  'ui.onboarding.unavailable':
    'Esta plantilla necesita componentes que no están instalados.',
  'ui.onboarding.update': 'actualizar registros',
  'ui.onboarding.welcome': 'Te damos la bienvenida a {app}',
  'ui.overview.add': 'Añadir widget',
  'ui.overview.add_none': 'No se pueden añadir más widgets a este resumen.',
  'ui.overview.add_title': 'Añadir un widget',
  'ui.overview.announce_added': 'Se añadió {widget}.',
  'ui.overview.announce_cancel': 'Se canceló el movimiento de {widget}.',
  'ui.overview.announce_configured': 'Se actualizó {widget}.',
  'ui.overview.announce_denied': 'No puedes cambiar este resumen.',
  'ui.overview.announce_drop':
    'Se movió {widget} a la posición {position} de {count}.',
  'ui.overview.announce_failed':
    'No se pudo mover {widget}. Se restauró el orden.',
  'ui.overview.announce_pickup':
    'Se seleccionó {widget}. Usa las flechas para elegir una posición y Espacio o Intro para soltar. Escape cancela.',
  'ui.overview.announce_position': '{widget}, posición {position} de {count}.',
  'ui.overview.announce_removed': 'Se eliminó {widget}.',
  'ui.overview.announce_reset':
    'Se restableció el resumen a sus valores predeterminados.',
  'ui.overview.announce_resized':
    '{widget} ocupa ahora {span} de {max} columnas de ancho.',
  'ui.overview.assistant_applied': 'El asistente actualizó este resumen.',
  'ui.overview.assistant_changed_since':
    'El resumen cambió después de la edición del asistente, por lo que no se deshizo.',
  'ui.overview.assistant_dismiss': 'Descartar',
  'ui.overview.assistant_undo': 'Deshacer',
  'ui.overview.assistant_undo_failed':
    'No se pudo deshacer el cambio del asistente.',
  'ui.overview.assistant_undone': 'Se deshizo el cambio del asistente.',
  'ui.overview.chart.label_column': 'Etiqueta',
  'ui.overview.chart.summary': 'Gráfico con {count} valores',
  'ui.overview.chart.table': 'Datos del gráfico',
  'ui.overview.chart.value_column': 'Valor',
  'ui.overview.configure': 'Configurar {widget}',
  'ui.overview.empty': 'Aún no hay widgets en este resumen.',
  'ui.overview.error': 'No se pudo cargar este widget.',
  'ui.overview.issue_invalid_format':
    'Usa solo letras, dígitos y separadores simples.',
  'ui.overview.issue_invalid_type': 'Este valor no es válido.',
  'ui.overview.issue_not_allowed': 'Esto no está disponible en este resumen.',
  'ui.overview.issue_not_in_choices': 'Elige uno de los valores de la lista.',
  'ui.overview.issue_out_of_range': 'Este valor está fuera del intervalo.',
  'ui.overview.issue_required': 'Este campo es obligatorio.',
  'ui.overview.issue_too_long': 'Este valor es demasiado largo.',
  'ui.overview.issue_unknown_option': 'No se reconoce esta opción.',
  'ui.overview.item': '{widget}, posición {position} de {count}',
  'ui.overview.label': 'Widgets del resumen',
  'ui.overview.line_items.computed': '(de las líneas)',
  'ui.overview.line_items.discount': 'Descuento',
  'ui.overview.line_items.discount_included': 'Incluye descuentos de',
  'ui.overview.line_items.empty': 'Sin líneas de detalle.',
  'ui.overview.line_items.mismatch': 'Las líneas suman {amount}.',
  'ui.overview.line_items.mismatch_subtotal':
    'El subtotal registrado es {amount}.',
  'ui.overview.line_items.mismatch_total': 'El total registrado es {amount}.',
  'ui.overview.line_items.rounded_document': 'Redondeado por documento',
  'ui.overview.line_items.subtotal': 'Subtotal',
  'ui.overview.line_items.subtotal_excluding_tax': 'Subtotal (sin impuestos)',
  'ui.overview.line_items.tax': 'Impuesto',
  'ui.overview.line_items.tax_included': 'Incluye {label} de',
  'ui.overview.line_items.tax_on': '{label} sobre',
  'ui.overview.line_items.total': 'Total',
  'ui.overview.loading': 'Cargando',
  // Shared Chart keys retain the canonical smrt-ui templates when composed.
  'ui.overview.metric.change_down':
    'Descenso de {value} respecto al período anterior',
  'ui.overview.metric.change_up':
    'Aumento de {value} respecto al período anterior',
  'ui.overview.move': 'Mover {widget}',
  'ui.overview.no_data': 'Aún no hay nada que mostrar.',
  'ui.overview.opt.body': 'Texto',
  'ui.overview.opt.body_help':
    'Admite encabezados, listas, negrita, cursiva, código y enlaces.',
  'ui.overview.opt.columns': 'Columnas',
  'ui.overview.opt.columns_help':
    'Nombres de campos para mostrar como columnas, separados por comas. Déjalo vacío para una lista simple.',
  'ui.overview.opt.direction': 'Dirección',
  'ui.overview.opt.direction_asc': 'Más antiguos o pequeños primero',
  'ui.overview.opt.direction_desc': 'Más recientes o grandes primero',
  'ui.overview.opt.field': 'Campo',
  'ui.overview.opt.field_help': 'El campo que se suma o promedia.',
  'ui.overview.opt.filter': 'Filtro',
  'ui.overview.opt.filter_help':
    'Un filtro con nombre que ofrece el origen de datos.',
  'ui.overview.opt.group_by': 'Agrupar por',
  'ui.overview.opt.limit': 'Filas',
  'ui.overview.opt.measure': 'Medida',
  'ui.overview.opt.measure_avg': 'Promedio',
  'ui.overview.opt.measure_count': 'Recuento',
  'ui.overview.opt.measure_max': 'Mayor',
  'ui.overview.opt.measure_min': 'Menor',
  'ui.overview.opt.measure_sum': 'Suma',
  'ui.overview.opt.model': 'Modelo',
  'ui.overview.opt.model_help': 'Los registros que lee el widget.',
  'ui.overview.opt.parent_field': 'Enlace a este registro',
  'ui.overview.opt.parent_field_help':
    'Con el filtro del elemento superior: el campo que apunta a este registro, cuando Campo es el que se mide.',
  'ui.overview.opt.period': 'Período',
  'ui.overview.opt.period_12m': 'Últimos 12 meses',
  'ui.overview.opt.period_30d': 'Últimos 30 días',
  'ui.overview.opt.period_7d': 'Últimos 7 días',
  'ui.overview.opt.period_90d': 'Últimos 90 días',
  'ui.overview.opt.period_all': 'Todo el tiempo',
  'ui.overview.opt.relation': 'Relación',
  'ui.overview.opt.relation_help':
    'La relación de líneas de detalle que se muestra, como su clave (OrderLine-orderId). Déjalo vacío para usar la primera.',
  'ui.overview.opt.relations': 'Relaciones',
  'ui.overview.opt.relations_help':
    'Qué registros relacionados tienen una pestaña, como claves de relación separadas por comas (Order-customerId). Déjalo vacío para todos.',
  'ui.overview.opt.section': 'Sección',
  'ui.overview.opt.section_help':
    'La sección de navegación cuyas páginas se muestran.',
  'ui.overview.opt.sort': 'Ordenar por',
  'ui.overview.opt.style': 'Estilo',
  'ui.overview.opt.style_bar': 'Barras',
  'ui.overview.opt.style_line': 'Línea',
  'ui.overview.opt.style_pie': 'Anillo',
  'ui.overview.opt.style_stat': 'Número destacado',
  'ui.overview.opt.style_table': 'Tabla',
  'ui.overview.opt.summaries': 'Fila de totales',
  'ui.overview.opt.summaries_help':
    'Cuenta las filas y suma las columnas de dinero y cantidad. Activado de forma predeterminada cuando existen esas columnas.',
  'ui.overview.opt.title': 'Título',
  'ui.overview.opt.title_help':
    'Se muestra encima del widget. Déjalo vacío para el valor predeterminado.',
  'ui.overview.options_cancel': 'Cancelar',
  'ui.overview.options_choose': 'Elegir',
  'ui.overview.options_failed': 'Algunas opciones requieren atención.',
  'ui.overview.options_new_title': 'Añadir {widget}',
  'ui.overview.options_none': 'Este widget no tiene opciones.',
  'ui.overview.options_save': 'Guardar',
  'ui.overview.options_title': 'Configurar {widget}',
  'ui.overview.records.empty': 'Sin registros que mostrar.',
  'ui.overview.records.total': '{count} en total',
  'ui.overview.records.view_all': 'Ver todo',
  'ui.overview.related.empty': 'Aún no hay registros relacionados.',
  'ui.overview.remove': 'Eliminar {widget}',
  'ui.overview.reset': 'Restablecer resumen predeterminado',
  'ui.overview.resize': 'Cambiar tamaño de {widget}',
  'ui.overview.resize_value': '{span} de {max} columnas',
  'ui.overview.retry': 'Volver a intentar',
  'ui.overview.shortcuts.empty': 'Sin páginas que mostrar.',
  'ui.overview.shortcuts.records_one': '{count} registro',
  'ui.overview.shortcuts.records_other': '{count} registros',
  'ui.overview.table.total': 'Total',
  'ui.overview.toolbar': 'Personalizar resumen',
  'ui.overview.unavailable': 'Este widget no está disponible.',
  'ui.overview.widget.activity.description':
    'Actividad reciente en todo tu espacio de trabajo.',
  'ui.overview.widget.activity.title': 'Actividad',
  'ui.overview.widget.chart.description':
    'Valores agrupados en un período, como barras o líneas.',
  'ui.overview.widget.chart.title': 'Gráfico',
  'ui.overview.widget.line_items.description':
    'Las líneas de un documento con sus totales.',
  'ui.overview.widget.line_items.title': 'Líneas de detalle',
  'ui.overview.widget.metric.description':
    'Un número, como un recuento o un total.',
  'ui.overview.widget.metric.title': 'Métrica',
  'ui.overview.widget.note.description': 'Texto con formato sencillo.',
  'ui.overview.widget.note.title': 'Nota',
  'ui.overview.widget.records.description':
    'Los registros más recientes o principales de un modelo.',
  'ui.overview.widget.records.title': 'Lista de registros',
  'ui.overview.widget.related.description':
    'Registros vinculados a este, una pestaña por tipo, con totales.',
  'ui.overview.widget.related.title': 'Registros relacionados',
  'ui.overview.widget.shortcuts.description':
    'Tarjetas con enlaces a las páginas de una sección.',
  'ui.overview.widget.shortcuts.title': 'Atajos',
  'ui.owner_setup.desktop_reopen':
    'Vuelve a abrir la aplicación de escritorio para iniciar sesión con un enlace nuevo.',
  'ui.owner_setup.email': 'Correo electrónico',
  'ui.owner_setup.heading': 'Configura tu aplicación local',
  'ui.owner_setup.intro':
    'Crea la cuenta real del propietario local. Esta invitación funciona una sola vez y permanece en este dispositivo.',
  'ui.owner_setup.link_missing_body':
    'Los enlaces de configuración funcionan una sola vez y durante poco tiempo. Ejecuta estos comandos desde la carpeta de la aplicación. La recuperación requiere detener primero la aplicación.',
  'ui.owner_setup.link_missing_heading':
    'Este enlace de configuración no existe o ha caducado',
  'ui.owner_setup.name': 'Nombre',
  'ui.owner_setup.recovery_open': 'Abrir un enlace de configuración nuevo',
  'ui.owner_setup.recovery_recover': 'Recuperar la invitación de configuración',
  'ui.owner_setup.submit': 'Crear propietario',
  'ui.owner_setup.tenant_name': 'Nombre del espacio de trabajo (opcional)',
  'ui.owner_setup.unavailable':
    'La configuración del propietario local no está disponible o ya se ha completado.',
  'ui.phone_bottom_bar.label': 'Principal',
  'ui.phone_bottom_bar.new': 'nuevo',
  'ui.phone_bottom_bar.unread': '{count} sin leer',
  'ui.localized.phone_input.could_not_start_voice_input':
    'No se pudo iniciar la entrada de voz',
  'ui.phone_input.downloading_model':
    'Descargando el modelo Whisper... {progress}%',
  'ui.localized.phone_input.failed_to_process_speech':
    'No se pudo procesar la voz',
  'ui.phone_input.invalid': 'Número de teléfono no válido',
  'ui.phone_input.mic_aria_label': 'Mantén pulsado para hablar',
  'ui.localized.phone_input.no_speech_detected_hold_longer_and_speak_clearly':
    'No se detectó voz. Mantén pulsado más tiempo y habla con claridad.',
  'ui.localized.phone_input.phone_number': 'Número de teléfono',
  'ui.localized.phone_input.processing': 'Procesando...',
  'ui.localized.phone_input.recording': 'Grabando...',
  'ui.phone_tab_bar.label': 'Principal',
  'ui.phone_tab_bar.more': 'Más',
  'ui.phone_top_bar.back': 'Volver a {label}',
  'ui.localized.s_t_t_test.adapter': 'Adaptador:',
  'ui.localized.s_t_t_test.adapter_initialized_successfully':
    '{adapter} se inicializó correctamente',
  'ui.localized.s_t_t_test.clear': 'Borrar',
  'ui.localized.s_t_t_test.current': 'Actual:',
  'ui.localized.s_t_t_test.downloading_model': 'Descargando modelo...',
  'ui.localized.s_t_t_test.error_message': 'Error: {message}',
  'ui.localized.s_t_t_test.error_starting_message':
    'Error al iniciar: {message}',
  'ui.localized.s_t_t_test.error_stopping_message':
    'Error al detener: {message}',
  'ui.localized.s_t_t_test.hold_to_record': 'Mantén pulsado para grabar',
  'ui.localized.s_t_t_test.initialize': 'Inicializar',
  'ui.localized.s_t_t_test.initializing_adapter': 'Inicializando {adapter}...',
  'ui.localized.s_t_t_test.logs': 'Registros:',
  'ui.localized.s_t_t_test.no': 'No',
  'ui.localized.s_t_t_test.no_result_yet': '(aún sin resultado)',
  'ui.localized.s_t_t_test.recording': 'Grabando...',
  'ui.localized.s_t_t_test.recording_started': 'Grabación iniciada',
  'ui.localized.s_t_t_test.recording_stopped': 'Grabación detenida',
  'ui.localized.s_t_t_test.result_result': 'Resultado: «{result}»',
  'ui.localized.s_t_t_test.starting_recording': 'Iniciando grabación...',
  'ui.localized.s_t_t_test.status': 'Estado:',
  'ui.localized.s_t_t_test.stopping_recording': 'Deteniendo grabación...',
  'ui.localized.s_t_t_test.transcript': 'Transcripción:',
  'ui.localized.s_t_t_test.yes': 'Sí',
  'ui.screens.advanced_fields': 'Campos avanzados',
  'ui.screens.back': 'Volver a {name}',
  'ui.screens.cancel': 'Cancelar',
  'ui.screens.create_action': 'Crear {name}',
  'ui.screens.create_title': 'Crear {name}',
  'ui.screens.delete': 'Eliminar',
  'ui.screens.delete_failed': 'No se pudo eliminar este registro.',
  'ui.screens.delete_message':
    'La eliminación de este registro es permanente. No se puede restaurar desde el historial de cambios.',
  'ui.screens.delete_title': '¿Eliminar el registro de {name}?',
  'ui.screens.derived_hint': 'Calculado a partir de las líneas de detalle.',
  'ui.screens.details': 'Detalles',
  'ui.screens.edit': 'Editar',
  'ui.screens.edit_title': 'Editar {name}',
  'ui.screens.empty_search': 'Nada coincide con esta búsqueda.',
  'ui.screens.empty_title': 'Aún no hay {name}',
  'ui.screens.error.invalid_datetime': 'Introduce una fecha y hora válidas.',
  'ui.screens.error.invalid_decimal': 'Introduce un número.',
  'ui.screens.error.invalid_integer': 'Introduce un número entero.',
  'ui.screens.error.invalid_json': 'Introduce JSON válido.',
  'ui.screens.error.invalid_money': 'Introduce un importe como 12.50.',
  'ui.screens.error.required': 'Este campo es obligatorio.',
  'ui.screens.items': 'Líneas de detalle',
  'ui.screens.load_failed': 'No se pudieron cargar estos datos.',
  'ui.screens.more_actions': 'Más acciones',
  'ui.screens.more_details': 'Más detalles',
  'ui.screens.no': 'No',
  'ui.screens.no_editable_fields':
    'No hay campos editables disponibles para este registro.',
  'ui.screens.not_found': 'Este registro ya no existe.',
  'ui.screens.not_set': 'Sin establecer',
  'ui.screens.reference_clear': 'Borrar {name}',
  'ui.screens.reference_empty': 'Sin registros coincidentes',
  'ui.screens.reference_error':
    'No se pudieron buscar los registros. Vuelve a intentarlo.',
  'ui.screens.reference_loading': 'Buscando…',
  'ui.screens.reference_missing_label':
    'Esta lista no ofrece nombres de registros que se puedan buscar.',
  'ui.screens.reference_missing_target':
    'Esta lista no está disponible en esta aplicación.',
  'ui.screens.reference_more': 'Cargar más registros',
  'ui.screens.reference_results': '{count} registros disponibles',
  'ui.screens.reference_search': 'Buscar {name}',
  'ui.screens.reference_unavailable': 'Registro vinculado no disponible',
  'ui.screens.related': 'Registros relacionados',
  'ui.screens.save': 'Guardar',
  'ui.screens.save_failed': 'No se pudieron guardar tus cambios.',
  'ui.screens.save_failed_reference':
    'No se pudieron guardar tus cambios. Referencia: {requestId}.',
  'ui.screens.search': 'Buscar {name}',
  'ui.screens.select_none': 'Sin establecer',
  'ui.screens.show_empty': 'Mostrar campos vacíos ({count})',
  'ui.screens.view_all': 'Ver todo',
  'ui.screens.yes': 'Sí',
  'ui.search_input.clear_aria_label': 'Borrar búsqueda',
  'ui.localized.search_input.search': 'Buscar',
  'ui.section_bar.breadcrumbs': 'Migas de pan',
  'ui.section_bar.navigation': 'Navegación de sección',
  'ui.section_menu.empty': 'Sin entradas en esta sección.',
  'ui.section_menu.label': 'Entradas de {label}',
  'ui.localized.select_input.select_an_option': 'Selecciona una opción...',
  'ui.settings.owner_approvals': 'Aprobaciones',
  'ui.settings.owner_approvals_empty':
    'No hay cambios pendientes de aprobación.',
  'ui.settings_catalog.next': 'Siguiente',
  'ui.settings_catalog.no_results': 'Ningún ajuste coincide con esta búsqueda.',
  'ui.settings_catalog.pagination': 'Paginación',
  'ui.settings_catalog.previous': 'Anterior',
  'ui.settings_catalog.result_range': '{start}–{end} de {total}',
  'ui.settings_catalog.results': 'Resultados de configuración',
  'ui.settings_catalog.search': 'Buscar ajustes',
  'ui.settings_catalog.search_action': 'Buscar',
  'ui.settings_catalog.select_item': 'Selecciona un ajuste para editarlo.',
  'ui.shell_layout_editor.delete': 'Eliminar',
  'ui.shell_layout_editor.delete_confirm':
    '¿Eliminar {label}? Sus elementos volverán a sus secciones predeterminadas.',
  'ui.shell_layout_editor.delete_section': 'Eliminar sección {label}',
  'ui.shell_layout_editor.description':
    'Elige qué paneles aparecen y organiza la navegación. Arrastra un asa, o enfócala, pulsa Espacio y usa las flechas.',
  'ui.shell_layout_editor.heading': 'Diseño de la interfaz',
  'ui.shell_layout_editor.icon_option': 'Usar el icono {icon}',
  'ui.shell_layout_editor.item_name': 'Nombre del elemento {label}',
  'ui.shell_layout_editor.navigation': 'Navegación',
  'ui.shell_layout_editor.new_section': 'Nueva sección',
  'ui.shell_layout_editor.new_section_label': 'Nueva sección',
  'ui.shell_layout_editor.panel_unavailable':
    'El panel {panel} no está disponible en esta aplicación.',
  'ui.shell_layout_editor.panels': 'Paneles',
  'ui.shell_layout_editor.preview': 'Vista previa',
  'ui.shell_layout_editor.preview_label': 'Vista previa de navegación',
  'ui.shell_layout_editor.rename_item': 'Renombrar {label}',
  'ui.shell_layout_editor.reset': 'Restablecer valores predeterminados',
  'ui.shell_layout_editor.reset_item': 'Restablecer {label} a {original}',
  'ui.shell_layout_editor.section_icon': 'Icono de {label}',
  'ui.shell_layout_editor.section_name': 'Nombre de la sección {label}',
  'ui.shell_layout_editor.show_entry': 'Mostrar {label} en la navegación',
  'ui.shell_layout_editor.show_panel': 'Mostrar panel {panel}',
  'ui.shell_layout_editor.show_title_for': 'Mostrar título de {label}',
  'ui.shell_layout_editor.sidebar_style': 'Presentación de barra lateral',
  'ui.shell_layout_editor.sortable_label':
    'Secciones y elementos de navegación',
  'ui.shell_layout_editor.start_expanded': 'Iniciar el panel {panel} expandido',
  'ui.shell_layout_editor.style_contextual_tree': 'Árbol',
  'ui.shell_layout_editor.style_palette': 'Paleta',
  'ui.shell_layout_editor.top_level': 'Nivel superior',
  'ui.shell_nav_toggle.collapse': 'Contraer {label}',
  'ui.shell_nav_toggle.expand': 'Expandir {label}',
  'ui.shell_nav_toggle.navigation': 'navegación',
  'ui.shell_region.footer': 'Pie',
  'ui.shell_region.header': 'Encabezado',
  'ui.shell_region.left_sidebar': 'Barra lateral izquierda',
  'ui.shell_region.right_sidebar': 'Barra lateral derecha',
  'ui.shell_settings.account': 'Cuenta',
  'ui.shell_settings.account_email': 'Correo electrónico',
  'ui.shell_settings.account_name': 'Nombre',
  'ui.shell_settings.account_signed_out': 'No has iniciado sesión.',
  'ui.shell_settings.appearance': 'Apariencia',
  'ui.shell_settings.color_scheme': 'Esquema de color',
  'ui.shell_settings.edit_layout_off': 'Editar diseño',
  'ui.shell_settings.edit_layout_on': 'Editando diseño',
  'ui.shell_settings.hide': 'Ocultar',
  'ui.shell_settings.hide_region': 'Ocultar {region}',
  'ui.shell_settings.layout': 'Diseño',
  'ui.shell_settings.panels': 'Áreas visibles',
  'ui.shell_settings.region_hidden': 'Oculto',
  'ui.shell_settings.region_shown': 'Visible',
  'ui.shell_settings.reset_layout': 'Restablecer diseño',
  'ui.shell_settings.shortcuts': 'Atajos de teclado',
  'ui.shell_settings.show': 'Mostrar',
  'ui.shell_settings.show_region': 'Mostrar {region}',
  'ui.shell_settings.sign_out': 'Cerrar sesión',
  'ui.shell_settings.sign_out_failed':
    'No se pudo cerrar la sesión. Vuelve a intentarlo.',
  'ui.shell_settings.theme': 'Tema',
  'ui.shell_settings_page.account_description':
    'Con qué cuenta has iniciado sesión y cómo cerrarla.',
  'ui.shell_settings_page.appearance_description':
    'Tema y esquema de color claro u oscuro.',
  'ui.shell_settings_page.back': 'Todos los ajustes',
  'ui.shell_settings_page.description':
    'Ajusta la apariencia, tu cuenta y el diseño del espacio de trabajo.',
  'ui.shell_settings_page.heading': 'Configuración',
  'ui.shell_settings_page.layout_description':
    'Muestra u oculta áreas del espacio de trabajo y restablece el diseño.',
  'ui.shell_settings_page.menu_label': 'Secciones de configuración',
  'ui.shell_settings_page.shortcuts_description':
    'Atajos de teclado para las áreas del espacio de trabajo.',
  'ui.shell_settings_panel.collapse': 'Contraer',
  'ui.shell_settings_panel.description':
    'Muestra u oculta las áreas del espacio de trabajo y restablece el diseño.',
  'ui.shell_settings_panel.disable_hotkeys': 'Desactivar atajos de teclado',
  'ui.shell_settings_panel.enable_hotkeys': 'Activar atajos de teclado',
  'ui.shell_settings_panel.expand': 'Expandir',
  'ui.shell_settings_panel.shell_settings': 'Configuración de la interfaz',
  'ui.shell_slot.footer_center': 'Pie, centro',
  'ui.shell_slot.footer_end': 'Pie, derecha',
  'ui.shell_slot.footer_start': 'Pie, izquierda',
  'ui.shell_slot.header_center': 'Encabezado, centro',
  'ui.shell_slot.header_end': 'Encabezado, derecha',
  'ui.shell_slot.header_start': 'Encabezado, izquierda',
  'ui.shell_slot.left_sidebar_footer': 'Barra lateral izquierda, pie',
  'ui.shell_slot.left_sidebar_header': 'Barra lateral izquierda, encabezado',
  'ui.shell_slot.right_sidebar_footer': 'Barra lateral derecha, pie',
  'ui.shell_slot.right_sidebar_header': 'Barra lateral derecha, encabezado',
  'ui.shell_slot.short_footer_center': 'Centro',
  'ui.shell_slot.short_footer_end': 'Derecha',
  'ui.shell_slot.short_footer_start': 'Izquierda',
  'ui.shell_slot.short_header_center': 'Centro',
  'ui.shell_slot.short_header_end': 'Derecha',
  'ui.shell_slot.short_header_start': 'Izquierda',
  'ui.shell_slot.short_sidebar_footer': 'Pie',
  'ui.shell_slot.short_sidebar_header': 'Encabezado',
  'ui.shortcuts_overlay.close': 'Cerrar',
  'ui.shortcuts_overlay.close_drawer': 'Cerrar panel desplegable',
  'ui.shortcuts_overlay.escape': 'Esc',
  'ui.shortcuts_overlay.open_shortcuts': 'Abrir atajos',
  'ui.sortable.cancel': 'Se canceló el movimiento de {item}.',
  'ui.sortable.drop':
    'Se movió {item} a {container}, posición {position} de {count}.',
  'ui.sortable.empty': 'Sin elementos en {container}.',
  'ui.sortable.failed': 'No se pudo mover {item}. Se restauró la lista.',
  'ui.sortable.group': '{label}, {count} elementos',
  'ui.sortable.label': 'Lista ordenable',
  'ui.sortable.move': 'Mover {item}',
  'ui.sortable.pickup':
    'Se seleccionó {item}. Destinos disponibles: {destinations}. Usa las flechas arriba y abajo para elegir una posición y Espacio o Intro para soltar. Escape cancela.',
  'ui.sortable.position':
    '{item}, posición {position} de {count} en {container}.',
  'ui.sortable.unavailable': '{container} no está disponible.',
  'ui.stt_test.adapter_browser': 'Navegador (Web Speech API)',
  'ui.stt_test.adapter_whisper_cpp': 'Whisper CPP',
  'ui.stt_test.adapter_whisper_wasm': 'Whisper WASM (v2)',
  'ui.stt_test.heading': 'Prueba del adaptador STT',
  'ui.stt_test.status_initializing': 'Inicializando...',
  'ui.stt_test.status_not_initialized': 'Sin inicializar',
  'ui.stt_test.status_ready': 'Listo',
  'ui.system_feed.chip_failed': 'Fallido',
  'ui.system_feed.chip_queued': 'En cola',
  'ui.system_feed.chip_running': 'En ejecución',
  'ui.system_feed.chip_workers': 'Procesos de trabajo',
  'ui.system_feed.description':
    'Consulta un punto de acceso de estado proporcionado por la aplicación y lo refleja en los paneles del sistema y los indicadores de estado.',
  'ui.system_feed.dispatch_panel': 'Despachar',
  'ui.system_feed.error_label': 'Último error',
  'ui.system_feed.fail_next': 'Provocar fallo en la próxima consulta',
  'ui.system_feed.jobs_panel': 'Tareas',
  'ui.system_feed.pause': 'Pausar consultas periódicas',
  'ui.system_feed.refresh': 'Actualizar ahora',
  'ui.system_feed.resume': 'Reanudar consultas periódicas',
  'ui.system_feed.schedules_panel': 'Programaciones',
  'ui.system_feed.status_label': 'Estado de la fuente',
  'ui.system_feed.tick_label': 'Ciclos',
  'ui.system_feed.title': 'Fuente del sistema',
  'ui.system_scope_panel.activities': 'Actividades',
  'ui.localized.system_scope_panel.no': 'No',
  'ui.localized.system_scope_panel.no_label': 'Sin {label}',
  'ui.system_scope_panel.no_running_work': 'Sin trabajo en curso',
  'ui.system_scope_panel.system_scope': 'Ámbito del sistema',
  'ui.system_status_chips.system_status': 'Estado del sistema',
  'ui.tenant_nav.collapse_layer': 'Contraer {label}',
  'ui.tenant_nav.expand_layer': 'Expandir {label}',
  'ui.tenant_nav.layers_label': 'Capas de contexto',
  'ui.tenant_nav.needs_attention': 'Requiere atención',
  'ui.tenant_nav.tenant_navigation': 'Navegación de organizaciones',
  'ui.tenant_nav.tools_label': 'Herramientas principales',
  'ui.localized.text_input.could_not_start_voice_input':
    'No se pudo iniciar la entrada de voz',
  'ui.text_input.downloading_model':
    'Descargando el modelo Whisper... {progress}%',
  'ui.localized.text_input.failed_to_process_speech':
    'No se pudo procesar la voz',
  'ui.text_input.invalid_email': 'Dirección de correo electrónico no válida',
  'ui.text_input.mic_aria_label': 'Mantén pulsado para hablar',
  'ui.localized.text_input.no_speech_detected_hold_longer_and_speak_clearly':
    'No se detectó voz. Mantén pulsado más tiempo y habla con claridad.',
  'ui.localized.text_input.processing': 'Procesando...',
  'ui.localized.text_input.recording': 'Grabando...',
  'ui.localized.textarea_input.could_not_start_voice_input':
    'No se pudo iniciar la entrada de voz',
  'ui.textarea_input.downloading_model':
    'Descargando el modelo Whisper... {progress}%',
  'ui.localized.textarea_input.failed_to_process_speech':
    'No se pudo procesar la voz',
  'ui.textarea_input.mic_aria_label': 'Mantén pulsado para hablar',
  'ui.localized.textarea_input.no_speech_detected_hold_longer_and_speak_clearly':
    'No se detectó voz. Mantén pulsado más tiempo y habla con claridad.',
  'ui.localized.textarea_input.processing': 'Procesando...',
  'ui.localized.textarea_input.recording': 'Grabando...',
  'ui.localized.tools_dock.close_tools_panel': 'Cerrar panel de herramientas',
  'ui.localized.tools_dock.label_tool_panel': 'Panel de la herramienta {label}',
  'ui.tools_dock.no_tools_available': 'Sin herramientas disponibles',
  'ui.tools_dock.no_tools_context':
    'No hay herramientas disponibles para el contexto actual.',
  'ui.tools_dock.select_tool': 'Selecciona una herramienta para comenzar.',
  'ui.localized.tools_dock.tools': 'Herramientas',
  'ui.localized.tools_dock.tools_panel': 'Panel de herramientas',
  'ui.tools_dock.workspace_tools': 'Herramientas del espacio de trabajo',
  'ui.localized.voice_input.loading_speech_recognition':
    'Cargando reconocimiento de voz...',
  'ui.localized.voice_input.start_listening': 'Empezar a escuchar',
  'ui.localized.voice_input.stop_listening': 'Dejar de escuchar',
  'ui.workspace_account_menu.current_tenant': '{tenant} — actual',
  'ui.shell_controls.connect': 'Conectarse a {label}',
  'ui.shell_controls.connection': 'Conexión',
  'ui.shell_controls.connecting': 'Conectando…',
  'ui.shell_controls.reauthorize': 'Volver a iniciar sesión',
  'ui.shell_controls.unsent': 'Sin enviar ({count})',
  'ui.shell_controls.syncing': 'Sincronizando…',
  'ui.shell_controls.sync': 'Sincronizar ahora',
  'ui.shell_controls.conflicts': 'Conflictos ({count})',
  'ui.shell_controls.failed': 'Errores ({count})',
  'ui.shell_controls.review': 'Revisar trabajo pendiente',
  'ui.shell_controls.review_conflicts': 'Revisar conflictos',
  'ui.shell_controls.unavailable': 'El trabajo pendiente no está disponible.',
  'ui.shell_controls.action_failed':
    'No se pudo completar la acción. Vuelve a intentarlo.',
  'ui.workspace_account_menu.open': 'Abrir menú de cuenta',
  'ui.workspace_account_menu.pending': '{count} pendientes',
  'ui.workspace_account_menu.sign_out': 'Cerrar sesión',
  'ui.workspace_shell.close_inspector': 'Cerrar inspector',
  'ui.localized.workspace_shell.close_navigation': 'Cerrar navegación',
  'ui.localized.workspace_shell.collapse_sidebar': 'Contraer barra lateral',
  'ui.localized.workspace_shell.expand_sidebar': 'Expandir barra lateral',
  'ui.localized.workspace_shell.inspector': 'Inspector',
  'ui.workspace_shell.inspector_tools': 'Herramientas del inspector',
  'ui.localized.workspace_shell.open_navigation': 'Abrir navegación',
  'ui.workspace_shell.primary_navigation': 'Navegación principal',
  'ui.workspace_shell.workspace_navigation':
    'Navegación del espacio de trabajo',
  'ui.svelte_preview.toggle': 'Aplicar unstyled.css',
  'ui.svelte_preview.title': 'Espacio de trabajo sin estilos',
  'ui.svelte_preview.navigation': 'Navegación del espacio de trabajo',
  'ui.svelte_preview.inspector': 'Herramientas del inspector',
  'ui.svelte_preview.drawer': 'Panel de la aplicación',
  'ui.svelte_preview.nestedTitle': 'Diseño de componentes anidados',
  'ui.svelte_preview.nestedBody':
    'La ranura de Card conserva el espaciado y la disposición de los controles del panel desplegable.',
  'ui.svelte_playground.displayName': 'Integración de Svelte',
  'ui.svelte_playground.title': 'Interfaz sin estilos',
  'ui.svelte_playground.description':
    'Regiones de la interfaz, paneles desplegables y componentes ordenados anidados en ranuras de Card.',
  'ui.svelte_playground.interactive': 'Interactivo',
  'ui.board.column_one': '{label}, {count} tarjeta',
  'ui.board.column_other': '{label}, {count} tarjetas',
  'ui.sortable.group_one': '{label}, {count} elemento',
  'ui.sortable.group_other': '{label}, {count} elementos',
  'ui.file_upload.rejected_type_one':
    'Se rechazó {count} archivo: tipo no permitido',
  'ui.file_upload.rejected_type_other':
    'Se rechazaron {count} archivos: tipo no permitido',
  'ui.file_upload.exceeds_max_size_one':
    '{count} archivo supera el tamaño máximo de {size}',
  'ui.file_upload.exceeds_max_size_other':
    '{count} archivos superan el tamaño máximo de {size}',
  'ui.connect_ai.checking': 'Comprobando {label}…',
  'ui.connect_ai.not_installed': '{label} no está instalado.',
  'ui.connect_ai.connected': '{label} está conectado.',
  'ui.connect_ai.finish':
    'Termina de iniciar sesión en {label} en tu navegador. Esta página se actualizará cuando termines.',
  'ui.connect_ai.tool_sign_in_failed':
    'No se completó el inicio de sesión en {label}. Vuelve a intentarlo.',
  'ui.search_input.default_placeholder': 'Buscar...',
  'ui.field_description.range': '{description} (entre {min} y {max})',
  'ui.field_description.min': '{description} (mínimo {min})',
  'ui.field_description.max': '{description} (máximo {max})',
  'ui.field_description.numberinput': 'Un número',
  'ui.field_description.moneyinput': 'Un importe monetario en dólares',
  'ui.field_description.measurementinput':
    'Una medida con valor y unidad (p. ej., «12 feet 6 inches»)',
  'ui.field_description.addressinput':
    'Una dirección postal con calle, ciudad, provincia, código postal y país',
  'ui.field_description.daterangeinput':
    'Un intervalo con fechas de inicio y fin (di «from [start] to [end]»)',
  'ui.date_input.parsing_dependency':
    'La interpretación de fechas en lenguaje natural requiere la dependencia opcional «chrono-node». Instálala con: pnpm add chrono-node',
  'ui.cookbook.features_label': 'Más',
  'ui.cookbook.links_label': 'Enlaces',
  'ui.cookbook.features_description':
    'Registros adicionales que añadiste uno a uno.',
  'ui.module_panel.expected_label': 'Se esperaba: {label}',
  'ui.activity_badge.count': '{label}: {count}',
  'ui.checkbox_input.description': 'Sí o no para {field}',
  'ui.form.microphone_monitoring_detail':
    'La supervisión del micrófono no está disponible: {message}',
  'ui.form.microphone_access_detail':
    'No se pudo acceder al micrófono: {message}',
  'ui.tools_dock.opened': 'Herramienta {label} abierta',
  'ui.command_palette.go_to': 'Ir a',
  'ui.command_palette.create': 'Crear',
  'ui.command_palette.records': 'Registros',
  'ui.command_palette.new_model': 'Nuevo registro de {model}',
  'ui.browser_ai.metadata.ai_loading_overlay.label':
    'Superposición de carga de IA',
  'ui.browser_ai.metadata.ai_loading_overlay.description':
    'Superposición de carga para operaciones de IA',
  'ui.browser_ai.metadata.capability_gate.label': 'Control de capacidades',
  'ui.browser_ai.metadata.capability_gate.description':
    'Mostrar contenido según las capacidades de IA',
  'ui.browser_ai.metadata.download_progress.label': 'Progreso de descarga',
  'ui.browser_ai.metadata.download_progress.description':
    'Indicador de progreso de descarga de modelos',
  'ui.browser_ai.metadata.stt_test.label': 'Prueba de reconocimiento de voz',
  'ui.browser_ai.metadata.stt_test.description':
    'Componente de prueba de transcripción de voz',
  'ui.browser_ai.metadata.voice_input.label': 'Entrada por voz',
  'ui.browser_ai.metadata.voice_input.description':
    'Componente de entrada por voz con reconocimiento de voz',
  'ui.browser_ai.metadata.module.label': 'IA del navegador',
  'ui.browser_ai.metadata.module.description':
    'Capacidades de IA del navegador: reconocimiento de voz, síntesis de voz y modelos de lenguaje mediante adaptadores',
  'ui.browser_ai.all_adapters_failed':
    'No se pudo cargar ningún adaptador de IA',
  'ui.browser_ai.download_cancelled': 'Descarga cancelada',
  'ui.browser_ai.speech_not_loaded': 'El modelo de voz no está cargado',
  'ui.browser_ai.speech_dependencies':
    'No se pudo cargar @happyvertical/speech. Instálalo junto con @huggingface/transformers y proporciona `loadSpeech: () => import("@happyvertical/speech/local")`.',
  'ui.cookbook.existing_records': 'Registros existentes de {model}',
  'ui.cookbook.entry_records_description':
    'Tus registros de {model}, en un solo lugar.',
  'ui.cookbook.section_overview': 'Resumen de {title}',
  'ui.browser_ai.no_adapter': 'Ninguno',
  'ui.page_action.yes': 'Sí',
  'ui.page_action.no': 'No',
  'ui.page_action.empty': '(vacío)',
  'ui.form.staged_one': '{count} cambio propuesto para revisión',
  'ui.form.staged_other': '{count} cambios propuestos para revisión',
  'ui.form.staged_rejected':
    '{count} cambios propuestos para revisión; {rejected} rechazados',
  'ui.form.propose_changes':
    'Proponer cambios en el formulario {form} para que la persona los revise',
  'ui.form.money_units_description':
    'Importe en unidades monetarias menores (céntimos)',
  'ui.form.money_units_field':
    '{description}. Los valores de WebMCP usan unidades monetarias menores enteras (céntimos).',
  'ui.form_scope.propose_values':
    'Proponer valores para el formulario «{form}». La persona los revisa y aplica; no se guarda ni se envía nada.',
  'ui.select_input.description_options': '{description}. Opciones: {options}',
  'ui.select_input.options_description': 'Opciones: {options}',
  'ui.importExport.issue.extraCellsDetail':
    '{cells} celdas, {columns} columnas',
  'ui.importExport.issue.withDetail': '{base} ({detail})',
  'ui.shell_icon.folder': 'carpeta',
  'ui.shell_icon.home': 'inicio',
  'ui.shell_icon.calendar': 'calendario',
  'ui.shell_icon.users': 'usuarios',
  'ui.shell_icon.school': 'escuela',
  'ui.shell_icon.shopping_bag': 'bolsa de compras',
  'ui.shell_icon.truck': 'camión',
  'ui.shell_icon.package': 'paquete',
  'ui.shell_icon.receipt': 'recibo',
  'ui.shell_icon.credit_card': 'tarjeta de crédito',
  'ui.shell_icon.bank': 'banco',
  'ui.shell_icon.book': 'libro',
  'ui.shell_icon.file_text': 'documento de texto',
  'ui.shell_icon.briefcase': 'maletín',
  'ui.shell_icon.wrench': 'llave inglesa',
  'ui.shell_icon.layers': 'capas',
  'ui.shell_icon.repeat': 'repetición',
  'ui.shell_icon.tag': 'etiqueta',
  'ui.shell_icon.archive': 'archivo',
  'ui.shell_icon.settings': 'configuración',
  'ui.manifest_nav.resources': 'Recursos',
  'ui.backup.where_title': 'Dónde y cuándo',
  'ui.backup.target': 'Guardar en',
  'ui.backup.target_none': 'Ningún lugar',
  'ui.backup.target_folder': 'Una carpeta',
  'ui.backup.target_vault': 'Bóveda',
  'ui.backup.folder': 'Carpeta',
  'ui.backup.folder_help':
    'La ruta completa de una carpeta en otra unidad, o de una que un programa de sincronización como Google Drive guarda en la nube. Las copias se cifran antes de escribirse.',
  'ui.backup.schedule': 'Frecuencia',
  'ui.backup.schedule_daily': 'Cada día',
  'ui.backup.schedule_weekly': 'Cada semana',
  'ui.backup.schedule_off': 'Solo cuando lo pida',
  'ui.backup.save': 'Guardar',
  'ui.backup.saved': 'Guardado.',
  'ui.backup.code_title': 'Código de recuperación',
  'ui.backup.code_why':
    'El código de recuperación abre tus copias en otro equipo. Sin él nadie puede abrirlas allí, y no se puede volver a mostrar. Guárdalo en papel o en un gestor de contraseñas, no en este equipo.',
  'ui.backup.code_create': 'Crear un código de recuperación',
  'ui.backup.code_new': 'Crear otro código',
  'ui.backup.code_shown':
    'Tu código de recuperación. Solo se muestra esta vez:',
  'ui.backup.code_type': 'Escribe el código para confirmar que lo has guardado',
  'ui.backup.code_enter_why':
    'Esta bóveda ya tiene copias. Introduce su código de recuperación para usarlas en este equipo.',
  'ui.backup.code_enter': 'Código de recuperación',
  'ui.backup.code_confirm': 'Confirmar',
  'ui.backup.code_kept': 'El código de recuperación está confirmado.',
  'ui.backup.status_title': 'Estado',
  'ui.backup.last': 'Última copia',
  'ui.backup.last_value': '{when}, {size} en total',
  'ui.backup.never': 'Nunca',
  'ui.backup.next': 'Próxima copia',
  'ui.backup.next_none': 'Sin programar',
  'ui.backup.next_soon': 'En breve',
  'ui.backup.running': 'Haciendo la copia…',
  'ui.backup.run': 'Hacer una copia ahora',
  'ui.backup.failed_at': 'La última copia no se hizo ({when}).',
  'ui.backup.retries': 'Se vuelve a intentar automáticamente.',
  'ui.backup.chain_unfollowed':
    'Todavía no se ha guardado nada en la bóveda desde este equipo.',
  'ui.backup.chain_unreadable':
    'No se pudo leer el registro de este equipo sobre el historial de la bóveda. Restaura desde la bóveda para repararlo.',
  'ui.backup.fingerprint': 'Huella de la última copia',
  'ui.backup.fingerprint_help':
    'Otro dispositivo que muestre la misma huella tiene el mismo historial.',
  'ui.backup.pending': 'Hay cambios que aún no están en la bóveda.',
  'ui.backup.read_only':
    'Otro dispositivo tiene datos más recientes en la bóveda, así que los cambios hechos en este equipo no se pueden guardar en ella.',
  'ui.backup.action_restore':
    'Restaura la última copia más abajo para seguir aquí.',
  'ui.backup.action_leave':
    'Para dejar de usar la bóveda en este equipo, elige otro lugar, o ninguno, en «Dónde y cuándo» y guarda. Tus datos se quedan como están.',
  'ui.backup.issue_lapsed':
    'El plan ya no incluye la bóveda. La aplicación funciona como siempre y los cambios se quedan en este equipo. Renueva el plan o elige una carpeta.',
  'ui.backup.issue_unavailable':
    'Ahora no se puede acceder a la bóveda. La aplicación funciona como siempre y hará la copia cuando responda. Revisa la conexión a internet si persiste.',
  'ui.backup.issue_position':
    'No se pudo leer la posición de este equipo en el historial de la bóveda. Restaura desde la bóveda para repararla.',
  'ui.backup.restore_title': 'Restaurar',
  'ui.backup.restore_help':
    'Sustituye todo lo que hay en la aplicación de este equipo por una copia. Lo sustituido se conserva al lado.',
  'ui.backup.restore_from': 'Restaurar desde',
  'ui.backup.find': 'Buscar copias',
  'ui.backup.which': 'Copia',
  'ui.backup.expect': 'Huella que muestra tu otro dispositivo (opcional)',
  'ui.backup.retired':
    'El equipo que hizo esta copia ya no se usa con esta aplicación',
  'ui.backup.accept':
    'Restaurarla aunque no se pueda demostrar que es la última',
  'ui.backup.restore': 'Restaurar…',
  'ui.backup.restore_confirm': '¿Sustituir todo por esta copia?',
  'ui.backup.restore_confirm_body':
    'Los cambios posteriores a la copia no están en ella. Los datos sustituidos se conservan en este equipo.',
  'ui.backup.restore_do': 'Restaurar',
  'ui.backup.restarting':
    'La copia está lista. La aplicación se está reiniciando…',
  'ui.backup.reopen':
    'La copia está lista. Cierra la aplicación y vuelve a abrirla para terminar.',
  'ui.backup.cancel': 'No restaurar',
  'ui.backup.restored': 'Restaurada ({when}).',
  'ui.backup.previous':
    'Los datos sustituidos están en {path}. Elimínalos cuando ya no los necesites.',
  'ui.backup.not_restored':
    'La restauración no se hizo ({when}) y no se cambió nada.',
  'ui.backup.refused': 'No ha funcionado. Inténtalo de nuevo.',
  'ui.backup.p_settings':
    'No se pudieron leer los ajustes guardados, así que no se hace ninguna copia. Elige de nuevo y guarda.',
  'ui.backup.p_folder':
    'No se puede usar esta carpeta. Comprueba que la unidad esté conectada, que solo tú puedas escribir en la carpeta y que no sea la de la propia aplicación.',
  'ui.backup.p_sign_in':
    'Nadie ha iniciado sesión en la cuenta de la bóveda. Inicia sesión e inténtalo de nuevo.',
  'ui.backup.p_busy':
    'Hay una copia o una restauración en curso. Inténtalo cuando termine.',
  'ui.backup.p_vault_busy':
    'Otro dispositivo está usando la bóveda. Inténtalo en unos momentos.',
  'ui.backup.p_refused':
    'La respuesta de la bóveda no es fiable, así que no se cambió nada. Si persiste, contacta con el soporte.',
  'ui.backup.p_not_offered': 'La bóveda no está disponible.',
  'ui.backup.p_code_needed':
    'Estas copias necesitan su código de recuperación.',
  'ui.backup.p_code_wrong':
    'Este código de recuperación no coincide. Revísalo e inténtalo de nuevo.',
  'ui.backup.p_code_not_kept':
    'Primero crea un código de recuperación y confírmalo.',
  'ui.backup.p_code_exists': 'El código de recuperación ya se confirmó.',
  'ui.backup.p_no_target': 'Primero elige dónde guardar la copia.',
  'ui.backup.p_damaged': 'Esta copia está dañada o incompleta. Elige otra.',
  'ui.backup.p_none': 'No se encontró ninguna copia de esta aplicación.',
  'ui.backup.p_other':
    'Esta copia es de otro equipo. Si ese ya no se usa con esta aplicación, indícalo abajo y vuelve a restaurar.',
  'ui.backup.p_other_kind':
    'Esta copia la hizo otro tipo de aplicación, así que no se puede abrir aquí. No se cambió nada.',
  'ui.backup.p_newer':
    'Existía una copia más reciente y falta. Compara la huella con otro dispositivo o acepta esta abajo.',
  'ui.backup.p_unverified':
    'No se puede demostrar que esta copia sea la última. Compara la huella con otro dispositivo o acéptala abajo.',
  'ui.backup.p_mismatch':
    'La última copia de la bóveda tiene otra huella, así que no se restauró.',
  'ui.backup.p_rolled_back':
    'La bóveda ofrece una copia más antigua que la que este equipo ya vio, así que no se usó. Contacta con el soporte.',
  'ui.backup.p_forked':
    'El historial de la bóveda no es el que seguía este equipo, así que no se usó. Contacta con el soporte.',
  'ui.backup.p_path':
    'Esta copia contiene nombres de archivo demasiado largos para la carpeta de la aplicación en este equipo. No se cambió nada. Usa una cuenta de usuario con un nombre más corto y restaura allí.',
  'ui.backup.account_title': 'Servicio de copias',
  'ui.backup.account_why':
    'Con un plan, esta app también puede guardar copias en la bóveda, un almacén cifrado en internet. Introduce el código de un solo uso que recibiste. Hasta entonces no se envía nada.',
  'ui.backup.account_code': 'Código de un solo uso',
  'ui.backup.account_connect': 'Conectar',
  'ui.backup.account_cut_off':
    'La conexión se interrumpió. Inténtalo de nuevo; no necesitas otro código.',
  'ui.backup.account_retry': 'Intentar de nuevo',
  'ui.backup.account_connected': 'Este ordenador está conectado.',
  'ui.backup.account_not_included':
    'Este ordenador está conectado, pero el plan no incluye copias de seguridad.',
  'ui.backup.account_unreachable':
    'Este ordenador está conectado, pero el servicio no responde. La app vuelve a preguntar por sí sola.',
  'ui.backup.account_refused':
    'El servicio ya no reconoce este ordenador. Desconéctalo y vuelve a conectarlo con un código nuevo.',
  'ui.backup.account_unreadable':
    'No se pudo leer la clave de esta conexión. Cierra la app y ábrela de nuevo.',
  'ui.backup.account_check': 'Comprobar de nuevo',
  'ui.backup.account_disconnect': 'Desconectar…',
  'ui.backup.account_disconnect_confirm': '¿Desconectar este ordenador?',
  'ui.backup.account_disconnect_body':
    'Este ordenador deja de guardar copias en la bóveda. Para conectarlo de nuevo necesitas un código nuevo. Tus datos, las copias de la bóveda y tu plan no cambian.',
  'ui.backup.account_disconnect_do': 'Desconectar',
  'ui.backup.account_code_lost':
    '¿Perdiste el código de recuperación? No se puede reemplazar, y sin él ningún otro ordenador puede abrir las copias hechas hasta ahora. Para empezar de nuevo, pide a tu proveedor una cuenta de copias nueva. Después desconecta aquí y conecta con el nuevo código de un solo uso.',
  'ui.backup.p_joined_elsewhere':
    'Otro ordenador configuró antes esta bóveda. Introduce el código de recuperación de ese ordenador. El código que se mostró aquí no sirve.',
  'ui.backup.p_connect_code':
    'Este código no fue aceptado. Revísalo o pide uno nuevo.',
  'ui.backup.p_service':
    'El servicio no respondió. Revisa la conexión a internet e inténtalo de nuevo.',
  'ui.phone_access.switch':
    'Permitir que los teléfonos vinculados se conecten a este equipo',
  'ui.phone_access.unavailable': 'Este servidor no puede atender teléfonos.',
  'ui.phone_access.now_on': 'El acceso desde el teléfono está activado.',
  'ui.phone_access.now_off': 'El acceso desde el teléfono está desactivado.',
  'ui.phone_access.saved': 'Guardado.',
  'ui.phone_access.save': 'Guardar dirección',
  'ui.phone_access.retry': 'Reintentar',
  'ui.phone_access.refused': 'No ha funcionado. Inténtalo de nuevo.',
  'ui.phone_access.problem_settings':
    'No se ha podido leer la configuración guardada, así que el acceso desde el teléfono está desactivado. Actívalo para volver a elegir.',
  'ui.phone_access.problem_phones':
    'No se ha podido leer la lista de teléfonos vinculados, así que ningún teléfono puede conectarse. El resto de la aplicación funciona con normalidad.',
  'ui.phone_access.problem_identity':
    'No se ha podido leer la clave de acceso de este equipo, así que ningún teléfono puede conectarse. El resto de la aplicación funciona con normalidad.',
  'ui.phone_access.problem_port':
    'Otro programa usa el puerto al que se conectan tus teléfonos vinculados. Ciérralo y vuelve a intentarlo.',
  'ui.phone_access.problem_start':
    'El acceso desde el teléfono no está en funcionamiento.',
  'ui.phone_access.pair_title': 'Vincular un teléfono',
  'ui.phone_access.pair_help':
    'Escanea este código con la aplicación de tu teléfono. Cada código vincula un teléfono y el siguiente aparece solo. Muéstralo únicamente a quien pueda usar esta aplicación.',
  'ui.phone_access.qr_label': 'Código de vinculación para tu teléfono',
  'ui.phone_access.no_address':
    'Este equipo no está en una red a la que pueda llegar un teléfono. Conéctalo a tu red y vuelve a intentarlo.',
  'ui.phone_access.ways_title': 'Cómo se conectan los teléfonos',
  'ui.phone_access.home_title': 'Red doméstica',
  'ui.phone_access.home_none':
    'Este equipo no tiene ahora ninguna dirección en una red doméstica.',
  'ui.phone_access.tailnet_title': 'Tu tailnet',
  'ui.phone_access.tailnet_none':
    'No se ha encontrado ninguna dirección de tailnet.',
  'ui.phone_access.tailnet_label':
    'Nombre o dirección de este equipo en la tailnet',
  'ui.phone_access.tailnet_help':
    'Opcional. Solo hace falta para usar un nombre o cuando no se encuentra la dirección. Los teléfonos ya vinculados deben vincularse otra vez para conocerla.',
  'ui.phone_access.tailnet_link': 'Cómo configurar una tailnet',
  'ui.phone_access.tailnet_invalid':
    'Escribe solo un nombre o una dirección, como my-mac o 100.64.0.7.',
  'ui.phone_access.relay_title': 'Fuera de casa',
  'ui.phone_access.relay_help':
    'Un servicio de retransmisión transmite la conexión cifrada entre tu teléfono y este equipo. No puede leerla.',
  'ui.phone_access.relay_switch':
    'Conectar mediante el servicio de retransmisión',
  'ui.backup.account_may_be_held':
    'El servicio no confirmó que liberó este ordenador. Puede que aún lo tenga para la cuenta anterior. Si otra cuenta no puede usar este ordenador para el acceso desde el teléfono, pide a tu proveedor que lo libere.',
  'ui.phone_access.p_desktop_elsewhere':
    'Otra cuenta todavía tiene este ordenador, así que los teléfonos no pueden llegar a él fuera de casa. Pide a tu proveedor que lo libere. Para vincular ahora un teléfono en casa, desactiva el servicio de retransmisión.',
  'ui.phone_access.p_too_many_desktops':
    'Tu cuenta no admite más ordenadores. Consulta a tu proveedor. Para vincular ahora un teléfono en casa, desactiva el servicio de retransmisión.',
  'ui.phone_access.p_not_registered':
    'El servicio no respondió, así que los teléfonos todavía no pueden llegar a este ordenador fuera de casa. Inténtalo de nuevo. Para vincular ahora un teléfono en casa, desactiva el servicio de retransmisión.',
  'ui.phone_pages.title': 'Hazlo en tu ordenador',
  'ui.phone_pages.body':
    'Esta parte de la app no se abre en un teléfono. Abre la app en tu ordenador para usarla.',
  'ui.phone_pages.setup':
    'Esta app todavía no está configurada. Termina los primeros pasos en tu ordenador y vuelve a abrirla aquí.',
  'ui.phone_access.relay_not_offered':
    'El servicio de retransmisión no está disponible para tu cuenta.',
  'ui.phone_access.relay_off':
    'El servicio de retransmisión no se está usando.',
  'ui.phone_access.relay_connecting':
    'Conectando con el servicio de retransmisión…',
  'ui.phone_access.relay_connected': 'Conectado al servicio de retransmisión.',
  'ui.phone_access.relay_waiting':
    'No se puede acceder al servicio de retransmisión. Se volverá a intentar automáticamente.',
  'ui.phone_access.relay_failed':
    'No se ha podido configurar el servicio de retransmisión.',
  'ui.phone_access.relay_refused_entitlement':
    'El servicio de retransmisión indica que tu cuenta no lo incluye.',
  'ui.phone_access.relay_refused_limit':
    'El servicio de retransmisión ha alcanzado el límite de tu cuenta.',
  'ui.phone_access.relay_refused_replaced':
    'Otra copia de esta aplicación ha ocupado la conexión de retransmisión.',
  'ui.phone_access.relay_refused_unauthorized':
    'El servicio de retransmisión no ha aceptado este equipo.',
  'ui.phone_access.phones_title': 'Teléfonos vinculados',
  'ui.phone_access.phones_none': 'Todavía no hay teléfonos vinculados.',
  'ui.phone_access.phone': 'Teléfono',
  'ui.phone_access.paired': 'Vinculado',
  'ui.phone_access.last_seen': 'Última conexión',
  'ui.phone_access.never': 'Nunca',
  'ui.phone_access.actions': 'Acciones',
  'ui.phone_access.revoke': 'Revocar',
  'ui.phone_access.revoke_named': 'Revocar {name}',
  'ui.phone_access.revoke_title': '¿Revocar {name}?',
  'ui.phone_access.revoke_body':
    'Se desconecta de inmediato y debe vincularse otra vez para conectarse.',
  'ui.phone_access.revoked': 'Se ha revocado {name}.',
  'ui.phone_access.phone_gone': 'Este teléfono ya no está vinculado.',
  'ui.local_services.now': 'ahora mismo',
};
