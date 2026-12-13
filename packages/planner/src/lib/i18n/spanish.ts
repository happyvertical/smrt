/** Exact Spanish stock wording. User and domain data is never translated. */
export const spanishMessages: Record<string, string> = {
  'planner.cookbook.hydration.backed_up':
    'No se pudo leer el recetario guardado ({reason}) y se conservó una copia. Se empieza con un recetario vacío.',
  'planner.cookbook.hydration.backup_refused':
    'No se pudo leer el recetario guardado ({reason}). Se empieza con un recetario vacío sin sobrescribirlo. Importa o restablece un recetario para volver a guardar.',
  'planner.cookbook.hydration.dropped':
    'Se eliminaron algunas personalizaciones de página guardadas porque no se pudieron usar: {details}',
  'planner.cookbook.hydration.unavailable_one':
    '{count} receta de este recetario no está disponible en esta versión: {ids}. Se conserva al guardar o exportar.',
  'planner.cookbook.hydration.unavailable_many':
    '{count} recetas de este recetario no están disponibles en esta versión: {ids}. Se conservan al guardar o exportar.',
  'planner.route.blueprint_moved':
    'El plano se trasladó a {tab} del planificador.',
  'planner.route.cookbook_moved':
    'El recetario está en {tab} del planificador.',
  'planner.route.export_link': 'la pestaña Exportar',
  'planner.route.recipe_options': 'Opciones de {section}',
  'planner.route.recipe_options_title':
    'Opciones de {section} · Planificador SMRT',
  'planner.route.recipe_help': 'Ayuda de {section}',
  'planner.route.recipe_help_title': 'Ayuda de {section} · Planificador SMRT',
  'planner.shell.static_demo': 'demostración estática',
  'planner.shell.ai_status': 'Estado de la IA',
  'planner.report.invalid_value':
    'Ese valor no es válido para {source}. ¿Qué valor querías usar?',
  'planner.report.invalid_operation':
    'No puedo usar esa operación en {source}. ¿Qué debería mostrar el informe en su lugar?',
  'planner.report.build_failed':
    'No pude crear ese informe. ¿Qué debería mostrar?',
  'planner.settings.tax.default_code': 'Predeterminado {rate}',
  'planner.settings.tax.component': 'Impuesto {rate}',
  'planner.copy.s_models_declare_saving_writes_field_policies_held_in_m_bd6f74':
    'de sus modelos. Al guardar se escriben las políticas de campos, por ahora en memoria.',
  'planner.copy.https_or_this_computer_36ffa6': '(https o este equipo).',
  'planner.copy.not_in_your_app_yet_43efa9': '(aún no está en tu aplicación)',
  'planner.copy.from_the_default_tax_rate_a_line_can_choose_another_cod_ac2c73':
    '), a partir del tipo impositivo predeterminado. Cada línea puede elegir otro código; un cliente exento no paga impuestos.',
  'planner.copy.or_download_the_cookbook_and_run_93a725':
    '), o descarga el recetario y ejecuta',
  'planner.copy.to_make_the_app_from_it_yourself_run_this_where_the_fil_10dd43':
    '). Para crear la aplicación por tu cuenta, ejecuta esto donde esté el archivo:',
  'planner.copy.and_sent_only_to_e40917': ', y se envía únicamente a',
  'planner.copy.downloaded_once_442f76': ', descargado una sola vez.',
  'planner.copy.one_sku_each_d052e7': ', cada una con su propio SKU',
  'planner.copy.running_on_this_device_159ec1':
    ', ejecutándose en este dispositivo.',
  'planner.copy.which_understands_more_478e24': ', que comprende más.',
  'planner.copy.clearing_the_editor_removes_your_custom_styles_styles_a_7c9dbd':
    '. Al vaciar el editor se eliminan tus estilos personalizados. Los estilos solo se aplican dentro de la aplicación y no pueden cargar archivos de otros sitios; añade',
  'planner.copy.ai_models_ae2bc7': '/ Modelos de IA',
  'planner.copy.all_packages_a2af96': '/ Todos los paquetes',
  'planner.copy.help_1ee597': '/ Ayuda',
  'planner.copy.what_it_needs_sets_81d1d8': '; sus requisitos determinan',
  'planner.copy.a_better_voice_you_can_download_is_coming_3eb295':
    'Próximamente habrá una voz mejor que podrás descargar.',
  'planner.copy.a_cookbook_is_a_ready_made_starting_point_the_recipes_m_1a5811':
    'Un recetario es un punto de partida listo para usar: las recetas, el menú y los ajustes que suele necesitar un tipo de negocio. Elige uno, revísalo y cambia lo que quieras en las otras pestañas.',
  'planner.copy.a_key_is_saved_for_another_address_so_it_is_not_used_he_3e46dd':
    'Hay una clave guardada para otra dirección, por lo que no se usa aquí. Pégala de nuevo para esta dirección.',
  'planner.copy.ai_11fb68': 'IA',
  'planner.copy.ai_models_35b8cb': 'Modelos de IA',
  'planner.copy.ai_models_smrt_planner_f599d3':
    'Modelos de IA · planificador smrt',
  'planner.copy.ai_settings_377c48': 'Ajustes de IA',
  'planner.copy.ai_settings_change_model_or_voice_94776c':
    'Ajustes de IA: cambiar el modelo o la voz',
  'planner.copy.ai_callable_eae039': 'Invocable por IA',
  'planner.copy.actions_ff8059': 'Acciones',
  'planner.copy.add_9fd728': 'Añadir',
  'planner.copy.add_sizes_or_colors_above_to_build_the_grid_173af7':
    'Añade tallas o colores arriba para crear la cuadrícula.',
  'planner.copy.add_the_asset_library_recipe_to_show_the_product_galler_2aa395':
    'Añade la receta Biblioteca de recursos para mostrar la galería de productos.',
  'planner.copy.add_this_recipe_to_set_its_options_68c693':
    'Añade esta receta para configurar sus opciones.',
  'planner.copy.address_56ef8f': 'Dirección',
  'planner.copy.advanced_styles_9b53f0': 'Estilos avanzados',
  'planner.copy.advanced_styles_smrt_planner_83573a':
    'Estilos avanzados · planificador smrt',
  'planner.copy.all_a52ace': 'Todos',
  'planner.copy.all_packages_2d79dd': 'Todos los paquetes',
  'planner.copy.all_packages_smrt_planner_7f43c5':
    'Todos los paquetes · planificador smrt',
  'planner.copy.also_adds_9d9324': 'También añade',
  'planner.copy.an_earlier_project_has_been_kept_as_a_recovery_copy_of__3c0cf6':
    'Se ha conservado un proyecto anterior como copia de recuperación de su recetario, registros de ejemplo y ajustes. Recupéralo para sustituir este proyecto o descarta la copia. Las conversaciones no se guardan.',
  'planner.copy.app_planning_8a2e56': 'Planificación de la aplicación',
  'planner.copy.appearance_3907fa': 'Apariencia',
  'planner.copy.apply_these_styles_2502bd': 'Aplicar estos estilos',
  'planner.copy.ask_your_agent_to_write_styles_here_or_start_with_a_sel_36eaed':
    'Pide a tu agente que escriba estilos aquí o empieza con un selector como',
  'planner.copy.assistant_391e40': 'Asistente',
  'planner.copy.assistant_mode_adbb9d': 'Modo del asistente',
  'planner.copy.assistant_unavailable_5efc56': 'Asistente no disponible',
  'planner.copy.back_to_cd9182': 'Volver a',
  'planner.copy.back_to_cookbooks_ccc118': 'Volver a los recetarios',
  'planner.copy.back_to_the_planner_0438af': 'Volver al planificador',
  'planner.copy.both_replace_everything_listed_above_download_a_copy_fi_7d5571':
    'Ambas opciones sustituyen todo lo indicado arriba; descarga primero una copia para conservarlo.',
  'planner.copy.brand_colour_e67ab0': 'Color de marca',
  'planner.copy.brand_colour_hex_bc6362': 'Color de marca hexadecimal',
  'planner.copy.breadcrumb_2bd873': 'Ruta de navegación',
  'planner.copy.browse_by_group_45aa89': 'Explorar por grupo',
  'planner.copy.browse_cookbooks_365466': 'Explorar recetarios',
  'planner.copy.browser_access_ab4b5a': 'Acceso desde el navegador.',
  'planner.copy.browser_voices_bf665a': 'Voces del navegador',
  'planner.copy.build_your_app_7005f0': 'Crear tu aplicación',
  'planner.copy.build_edit_validate_and_export_your_cookbook_without_a__ed28d7':
    'Crea, edita, valida y exporta tu recetario sin un modelo. No se contacta con ningún proveedor ni se descarga ningún modelo para el navegador.',
  'planner.copy.built_into_your_browser_6a81c0': 'Integrado en tu navegador.',
  'planner.copy.cli_commands_a13cc6': 'Comandos de CLI',
  'planner.copy.cli_or_download_the_cookbook_and_run_8a13f1':
    'CLI, o descarga el recetario y ejecuta',
  'planner.copy.calculated_from_quantity_price_discount_and_tax_39e49b':
    'Calculado a partir de la cantidad, el precio, el descuento y los impuestos.',
  'planner.copy.calculated_from_the_line_items_a73326':
    'Calculado a partir de las líneas.',
  'planner.copy.calculated_from_the_payments_applied_to_this_record_e1a02e':
    'Calculado a partir de los pagos aplicados a este registro.',
  'planner.copy.cancel_19766e': 'Cancelar',
  'planner.copy.changing_modes_happens_only_when_you_choose_it_here_47a713':
    'El modo solo cambia cuando lo eliges aquí.',
  'planner.copy.checking_this_browser_7a9d60': 'Comprobando este navegador.',
  'planner.copy.choose_brand_colour_0f483a': 'Elegir color de marca',
  'planner.copy.clear_selection_cea4d2': 'Borrar selección',
  'planner.copy.combinations_fcf218': 'Combinaciones',
  'planner.copy.connect_other_tools_4461c4': 'Conectar otras herramientas',
  'planner.copy.continue_31fbef': 'Continuar',
  'planner.copy.continue_with_your_current_plan_de3d2b':
    'Continuar con tu plan actual.',
  'planner.copy.contrast_08795b': 'Contraste',
  'planner.copy.cookbook_applied_586502': 'Recetario aplicado',
  'planner.copy.cookbook_file_cd6cfa': 'Archivo de recetario',
  'planner.copy.cookbooks_9a0d9d': 'Recetarios',
  'planner.copy.copy_command_9a01fe': 'Copiar comando',
  'planner.copy.copy_prompt_ffc64b': 'Copiar instrucciones',
  'planner.copy.corner_radius_76a6d9': 'Radio de las esquinas',
  'planner.copy.could_not_use_this_cookbook_576ea8':
    'No se pudo usar este recetario',
  'planner.copy.currency_3ac1a9': 'Moneda',
  'planner.copy.custom_css_9d3b9a': 'CSS personalizado',
  'planner.copy.default_payment_terms_914757':
    'Condiciones de pago predeterminadas',
  'planner.copy.default_tax_rate_40cadb': 'Tipo impositivo predeterminado',
  'planner.copy.defaults_for_this_app_they_apply_to_new_records_only_ex_533fe8':
    'Valores predeterminados de esta aplicación. Solo se aplican a registros nuevos; los existentes conservan sus valores.',
  'planner.copy.delete_e2d0a5': 'Eliminar',
  'planner.copy.demo_status_not_reported_for_this_feature_68a496':
    'No se ha indicado el estado de demostración de esta función.',
  'planner.copy.density_77a283': 'Densidad',
  'planner.copy.discard_saved_copy_713031': 'Descartar copia guardada',
  'planner.copy.dismiss_preserved_edit_b30db5': 'Descartar edición conservada',
  'planner.copy.download_cookbook_99c088': 'Descargar recetario',
  'planner.copy.download_writes_7e974c': 'La descarga escribe',
  'planner.copy.edit_464c4f': 'Editar',
  'planner.copy.everything_s_m_r_t_can_add_to_your_app_switch_a_feature_fdb623':
    'Todo lo que s-m-r-t puede añadir a tu aplicación. Activa una función para añadirla, junto con sus requisitos, a tu recetario. Cada etiqueta indica hasta dónde funciona en esta demostración del navegador; las entradas del menú aparecen en la barra lateral, mientras que los widgets, páginas y paneles se enumeran para la aplicación real y no se montan aquí.',
  'planner.copy.export_366489': 'Exportar',
  'planner.copy.export_action_failed_64ad65': 'Error al exportar',
  'planner.copy.export_tab_101292': 'Pestaña Exportar',
  'planner.copy.export_the_app_c995b9': 'Exportar la aplicación',
  'planner.copy.exposure_can_only_be_narrowed_20c61c':
    'Exposición (solo puede restringirse)',
  'planner.copy.features_5697d0': 'Funciones',
  'planner.copy.fields_616f48': 'Campos',
  'planner.copy.filter_by_package_07316a': 'Filtrar por paquete',
  'planner.copy.font_64d0b3': 'Fuente',
  'planner.copy.for_connecting_other_software_or_an_ai_assistant_to_thi_408c42':
    'Para conectar otros programas o un asistente de IA a esta aplicación. s-m-r-t lo genera todo a partir del modelo; nada se ha escrito a mano.',
  'planner.copy.forget_the_key_6a0aa1': 'Olvidar la clave',
  'planner.copy.generated_from_the_parameters_9393b5':
    'Generado a partir de los parámetros',
  'planner.copy.getting_ready_03e04a': 'Preparando…',
  'planner.copy.hands_free_120969': 'Manos libres',
  'planner.copy.hear_35e856': 'Escuchar',
  'planner.copy.help_text_c4cd2b': 'Texto de ayuda',
  'planner.copy.hidden_by_the_recipe_e89fb2': 'Oculto por la receta:',
  'planner.copy.i_don_t_need_ai_let_s_just_build_509ae1':
    'No necesito IA, empecemos a crear',
  'planner.copy.images_stay_in_this_browser_demo_and_are_linked_through_3800a9':
    'Las imágenes permanecen en esta demostración del navegador y se vinculan mediante ProductAsset.',
  'planner.copy.import_cookbook_ec8ea7': 'Importar recetario…',
  'planner.copy.import_failed_0a26f4': 'Error de importación',
  'planner.copy.import_or_reset_project_cd271e':
    'Importar o restablecer proyecto',
  'planner.copy.import_swaps_this_cookbook_for_one_from_a_file_reset_pr_cdc6ec':
    'La importación sustituye este recetario por uno de un archivo. Restablecer el proyecto también borra la conversación, los registros de ejemplo y el borrador actual de creación.',
  'planner.copy.in_this_cookbook_6b0c1a': 'En este recetario',
  'planner.copy.in_use_750af7': 'En uso',
  'planner.copy.inference_off_c8fec3': 'Inferencia desactivada',
  'planner.copy.key_99a52d': 'Clave',
  'planner.copy.kitchen_edit_needs_attention_43e6fd':
    'La edición de Kitchen necesita atención',
  'planner.copy.kitchen_live_preview_c56db9':
    'Vista previa en directo de Kitchen:',
  'planner.copy.label_0e6637': 'Etiqueta',
  'planner.copy.live_preview_f65ddc': 'Vista previa en directo',
  'planner.copy.loading_sample_data_cc78ac': 'Cargando datos de ejemplo...',
  'planner.copy.loading_47d2a5': 'Cargando...',
  'planner.copy.mcp_tools_1a32c9': 'Herramientas MCP',
  'planner.copy.make_this_app_your_own_with_css_changes_appear_as_you_t_4e97ae':
    'Personaliza esta aplicación con CSS. Los cambios aparecen mientras escribes y se guardan con tu recetario.',
  'planner.copy.menu_99af66': 'Menú',
  'planner.copy.menu_entries_5ff7f6': 'Entradas del menú',
  'planner.copy.methods_869662': 'Métodos',
  'planner.copy.model_5e2c61': 'Modelo',
  'planner.copy.model_download_progress_273d2f':
    'Progreso de descarga del modelo',
  'planner.copy.model_provider_ea7038': 'Proveedor del modelo',
  'planner.copy.models_d17d2d': 'Modelos',
  'planner.copy.models_no_recipe_covers_add_one_to_give_it_a_list_and_a_a131b9':
    'Modelos que ninguna receta incluye. Añade uno para darle una lista y un formulario propios bajo Más en el menú.',
  'planner.copy.moved_smrt_planner_5ea710': 'Trasladado · planificador smrt',
  'planner.copy.needs_5f9bbd': 'Necesita',
  'planner.copy.needs_771ff6': 'Necesita:',
  'planner.copy.new_18fdd5': 'Nuevo',
  'planner.copy.new_documents_use_48ade2': 'Los documentos nuevos usan',
  'planner.copy.next_in_your_terminal_d3c1ab':
    'A continuación, en tu terminal:',
  'planner.copy.no_features_match_0558dd': 'Ninguna función coincide con «',
  'planner.copy.no_package_is_called_2c983a': 'Ningún paquete se llama',
  'planner.copy.no_packages_match_934411': 'Ningún paquete coincide con «',
  'planner.copy.no_records_yet_create_one_above_3b97f2':
    'Aún no hay registros. Crea uno arriba.',
  'planner.copy.no_thanks_497807': 'No, gracias',
  'planner.copy.none_dc937b': 'Ninguno',
  'planner.copy.none_yet_bd3ce6': 'Todavía ninguno.',
  'planner.copy.not_now_a0e63d': 'Ahora no',
  'planner.copy.not_set_4895f7': 'Sin configurar',
  'planner.copy.nothing_customised_yet_add_recipes_or_apply_a_cookbook__889bd8':
    'Aún no hay personalizaciones. Añade recetas o aplica primero un recetario.',
  'planner.copy.nothing_selected_yet_choose_a_package_below_62ce62':
    'Aún no hay nada seleccionado. Elige un paquete abajo.',
  'planner.copy.on_its_own_it_would_be_ed2476': 'Por sí solo sería',
  'planner.copy.once_per_document_0feaeb': 'Una vez por documento',
  'planner.copy.options_d0db8b': 'Opciones',
  'planner.copy.order_6be090': 'Orden',
  'planner.copy.package_catalog_ac79a6': 'Catálogo de paquetes',
  'planner.copy.packages_40a208': 'Paquetes',
  'planner.copy.paste_it_into_claude_code_codex_or_another_coding_agent_8b7b65':
    'Pégalo en Claude Code, Codex u otro agente de programación. Las instrucciones incluyen el recetario y crean la aplicación',
  'planner.copy.paste_your_key_e3c28a': 'Pega tu clave',
  'planner.copy.per_line_141de1': 'Por línea',
  'planner.copy.plan_the_app_98e27a': 'Planificar la aplicación',
  'planner.copy.planner_38581d': 'Planificador',
  'planner.copy.preserved_cookbook_edit_49e8f3':
    'Edición del recetario conservada',
  'planner.copy.preserved_edit_ed0aa9': 'Edición conservada',
  'planner.copy.preview_json_4ad2f6': 'Vista previa de JSON',
  'planner.copy.previous_saved_plan_available_270148':
    'Hay un plan anterior guardado',
  'planner.copy.prices_include_tax_a8e706': 'Los precios incluyen impuestos',
  'planner.copy.product_images_b65675': 'Imágenes del producto',
  'planner.copy.project_985959': 'Proyecto',
  'planner.copy.project_action_could_not_finish_750883':
    'No se pudo completar la acción del proyecto',
  'planner.copy.project_settings_fccd73': 'Ajustes del proyecto',
  'planner.copy.prompt_for_your_coding_agent_c921d4':
    'Instrucciones para tu agente de programación',
  'planner.copy.rest_routes_66054d': 'Rutas REST',
  'planner.copy.read_replies_aloud_462e51': 'Leer las respuestas en voz alta',
  'planner.copy.read_replies_aloud_text_to_speech_e38325':
    'Leer respuestas en voz alta, texto a voz',
  'planner.copy.recipes_d66428': 'Recetas',
  'planner.copy.record_not_found_60de36': 'Registro no encontrado',
  'planner.copy.recover_previous_plan_3f6499': 'Recuperar plan anterior',
  'planner.copy.recover_the_previous_plan_c1c93a':
    '¿Recuperar el plan anterior?',
  'planner.copy.remember_this_plan_bef2b5': 'Recordar este plan',
  'planner.copy.remembering_keeps_your_cookbook_sample_records_and_sett_f4b40c':
    'Al recordar se conservan el recetario, los registros de ejemplo y los ajustes en este dispositivo después de cerrar la sesión. Las conversaciones y los borradores de contacto o solicitudes permanecen en la sesión de la pestaña actual. Desactívalo para eliminar la copia del proyecto guardada.',
  'planner.copy.remove_them_c4152f': 'Eliminarlos',
  'planner.copy.reorder_move_or_hide_navigation_entries_and_choose_whic_2efcdb':
    'Reordena, mueve u oculta entradas de navegación y elige qué paneles mostrar. La disposición se guarda con el recetario.',
  'planner.copy.replace_the_current_cookbook_7909ea':
    '¿Sustituir el recetario actual?',
  'planner.copy.replaces_your_current_recipes_menu_and_sample_records_73910f':
    'Sustituye tus recetas, menú y registros de ejemplo actuales.',
  'planner.copy.replaces_your_recipes_menu_and_sample_records_bf4d02':
    'Sustituye tus recetas, menú y registros de ejemplo.',
  'planner.copy.reset_brand_colour_ad4a0f': 'Restablecer color de marca',
  'planner.copy.reset_project_b81442': 'Restablecer proyecto',
  'planner.copy.reset_this_project_e33154': '¿Restablecer este proyecto?',
  'planner.copy.reset_to_recipe_defaults_abb801':
    'Restablecer valores de la receta',
  'planner.copy.retry_same_edit_855d05': 'Reintentar la misma edición',
  'planner.copy.save_1509f5': 'Guardar',
  'planner.copy.save_options_8d9fe6': 'Guardar opciones',
  'planner.copy.search_49c266': 'Buscar',
  'planner.copy.search_features_553524': 'Buscar funciones',
  'planner.copy.search_models_packages_and_fields_64eab2':
    'Buscar modelos, paquetes y campos',
  'planner.copy.search_packages_d700f7': 'Buscar paquetes',
  'planner.copy.search_packages_models_and_fields_eb9774':
    'Buscar paquetes, modelos y campos',
  'planner.copy.secrets_names_only_a2e153': 'Secretos (solo nombres):',
  'planner.copy.section_not_found_148db3': 'Sección no encontrada',
  'planner.copy.send_to_kitchen_is_off_23e459':
    'El envío a Kitchen está desactivado',
  'planner.copy.send_to_kitchen_needs_its_link_63c8f1':
    'El envío a Kitchen necesita su enlace',
  'planner.copy.send_when_i_stop_talking_9009ce':
    'Enviar cuando deje de hablar',
  'planner.copy.sends_your_message_after_a_short_pause_needs_hands_free_81f1a3':
    'Envía tu mensaje tras una breve pausa. Requiere Manos libres.',
  'planner.copy.sent_to_the_kitchen_40740d': 'Enviado a Kitchen',
  'planner.copy.server_aef7de': 'Servidor',
  'planner.copy.set_up_the_assistant_472a04': 'Configurar el asistente',
  'planner.copy.set_up_your_assistant_24f378': 'Configura tu asistente',
  'planner.copy.settings_74a883': 'Ajustes',
  'planner.copy.shape_and_contrast_7feacf': 'Forma y contraste',
  'planner.copy.show_all_2150d8': 'Mostrar todo',
  'planner.copy.single_records_f9f60b': 'Registros individuales',
  'planner.copy.speak_cb09d4': 'Hablar',
  'planner.copy.specs_e1f443': 'Especificaciones',
  'planner.copy.speech_model_b2f052': 'Modelo de voz',
  'planner.copy.speech_model_download_65e575': 'Descarga del modelo de voz',
  'planner.copy.start_when_i_talk_stop_when_i_pause_230bb3':
    'Empieza cuando hablo y se detiene cuando hago una pausa.',
  'planner.copy.stays_on_while_52f861': 'Permanece activo mientras',
  'planner.copy.stop_using_ef22ba': 'Dejar de usar',
  'planner.copy.stored_in_the_05f2bf': 'Se guarda en',
  'planner.copy.tax_codes_4794ed': 'Códigos de impuestos',
  'planner.copy.tax_rounding_ab8fb4': 'Redondeo de impuestos',
  'planner.copy.test_connection_5bcf31': 'Probar conexión',
  'planner.copy.the_blueprint_moved_to_the_planner_s_2de9bc':
    'El esquema se ha trasladado a la pestaña del planificador',
  'planner.copy.the_cookbook_is_in_the_planner_s_5e4aab':
    'El recetario está en la pestaña del planificador',
  'planner.copy.the_app_is_paused_until_this_edit_is_retried_the_same_c_dde274':
    'La aplicación está en pausa hasta que se reintente esta edición. Se enviará el mismo comando para que Kitchen pueda reconocer de forma segura una operación anterior completada.',
  'planner.copy.the_assistant_is_not_set_up_adac8b':
    'El asistente no está configurado.',
  'planner.copy.the_assistant_runs_a_small_model_on_your_graphics_card__d808b7':
    'El asistente ejecuta un modelo pequeño en tu tarjeta gráfica mediante WebGPU, que este navegador no ofrece. Prueba una versión reciente de Chrome, Edge o Safari en un ordenador. Todo lo demás sigue igual: las tarjetas del planificador añaden y quitan recetas sin él.',
  'planner.copy.the_assistant_s_language_model_97c7d1':
    'El modelo de lenguaje del asistente',
  'planner.copy.the_country_codes_are_smrt_s_examples_check_they_apply__210116':
    'Los códigos de países son ejemplos de smrt; comprueba que sean aplicables antes de usarlos.',
  'planner.copy.the_kitchen_could_not_use_this_cookbook_c96aa4':
    'Kitchen no pudo usar este recetario',
  'planner.copy.the_kitchen_is_running_but_this_page_was_opened_without_805f36':
    'Kitchen está en marcha, pero esta página se abrió sin su token de un solo uso. Abre la dirección',
  'planner.copy.the_model_could_not_start_27b63d':
    'No se pudo iniciar el modelo:',
  'planner.copy.the_planner_will_show_your_app_here_as_we_plan_it_16fdfa':
    'El planificador mostrará aquí tu aplicación mientras la diseñamos.',
  'planner.copy.the_speech_model_is_already_on_this_device_turn_on_voic_c86a19':
    'El modelo de voz ya está en este dispositivo. ¿Activar el dictado para hablar con el asistente?',
  'planner.copy.the_whole_catalog_a_package_at_a_time_recipes_on_the_pl_190eff':
    'Todo el catálogo, paquete por paquete. Las recetas del planificador ofrecen un comienzo más sencillo: añaden una sección de una aplicación, no todos los modelos de un paquete. Tus selecciones quedan en la URL para que puedas compartir la maqueta.',
  'planner.copy.theme_change_6439c3': 'Cambio de tema',
  'planner.copy.theme_default_689a15': 'Valor predeterminado del tema',
  'planner.copy.theme_look_5ca480': 'Aspecto del tema',
  'planner.copy.theme_restored_1c580b': 'Tema restaurado.',
  'planner.copy.theme_settings_697b00': 'Ajustes del tema',
  'planner.copy.there_is_no_help_for_04baf8': 'No hay ayuda para',
  'planner.copy.think_7ed41c': 'Pensar',
  'planner.copy.this_app_exposes_no_generated_rest_mcp_or_cli_surface_8a2710':
    'Esta aplicación no expone ninguna interfaz REST, MCP o CLI generada.',
  'planner.copy.this_browser_has_no_webgpu_which_the_model_needs_try_a__eca18b':
    'Este navegador no dispone de WebGPU, que el modelo necesita. Prueba una versión reciente de Chrome, Edge o Safari en un ordenador. El planificador funciona sin él.',
  'planner.copy.this_browser_has_no_speech_synthesis_9a3422':
    'Este navegador no dispone de síntesis de voz.',
  'planner.copy.this_browser_is_not_saving_your_cookbook_so_it_is_kept__cda8ed':
    'Este navegador no está guardando tu recetario, por lo que solo se conserva en memoria. Expórtalo desde la pestaña Exportar del planificador para guardar una copia.',
  'planner.copy.this_cookbook_brings_its_own_css_it_is_not_applied_unti_1ef4be':
    'Este recetario incluye su propio CSS. No se aplicará hasta que lo revises y apruebes.',
  'planner.copy.this_record_is_not_in_your_app_s_sample_data_7ed59b':
    'Este registro no está en los datos de ejemplo de tu aplicación.',
  'planner.copy.this_section_is_not_in_your_app_a38a5e':
    'Esta sección no está en tu aplicación.',
  'planner.copy.this_site_s_server_answers_the_assistant_what_you_type__167fad':
    'El servidor de este sitio responde al asistente. Lo que escribes y un breve resumen de tu plan se envían a él. No se descarga nada.',
  'planner.copy.this_version_of_3da2a7': 'Esta versión de',
  'planner.copy.undo_theme_change_fd61d5': 'Deshacer cambio de tema',
  'planner.copy.unknown_package_beb74b': 'Paquete desconocido',
  'planner.copy.unload_6b88fe': 'Descargar de memoria',
  'planner.copy.use_c36d81': 'Usar',
  'planner.copy.use_a_hex_colour_like_c2410c_d46945':
    'Usa un color hexadecimal como #c2410c.',
  'planner.copy.use_the_downloadable_model_instead_d84c3c':
    'Usar el modelo descargable en su lugar',
  'planner.copy.use_this_cookbook_c313b5': 'Usar este recetario',
  'planner.copy.use_this_model_1f2ba2': 'Usar este modelo',
  'planner.copy.using_afe773': 'En uso:',
  'planner.copy.view_dcc839': 'Ver',
  'planner.copy.voice_typing_5081d1': 'Dictado por voz',
  'planner.copy.voice_typing_could_not_start_69c183':
    'No se pudo iniciar el dictado:',
  'planner.copy.voice_typing_speech_to_text_f1469f':
    'Dictado por voz, voz a texto',
  'planner.copy.wait_for_the_assistant_to_finish_or_stop_it_before_cont_f9f316':
    'Espera a que el asistente termine o detenlo antes de continuar.',
  'planner.copy.waiting_for_a_kitchen_plan_a5709a':
    'Esperando un plan de Kitchen…',
  'planner.copy.what_it_adds_032f23': 'Lo que añade',
  'planner.copy.what_you_type_and_a_short_summary_of_your_plan_is_sent__04233b':
    'Lo que escribes y un breve resumen de tu plan se envían a este punto de conexión.',
  'planner.copy.what_your_app_must_also_do_beyond_its_features_unique_r_71eb64':
    'Lo que tu aplicación también debe hacer más allá de sus funciones: reglas propias, flujos de trabajo e integraciones. Se incluyen en las instrucciones de creación y el recetario exportado.',
  'planner.copy.you_get_4cd8ef': 'Obtienes',
  'planner.copy.your_app_9c3728': 'Tu aplicación',
  'planner.copy.your_app_starts_here_0b322d': 'Tu aplicación empieza aquí',
  'planner.copy.your_browser_can_t_do_voice_typing_on_its_own_download__716909':
    'Tu navegador no puede dictar por sí solo. Descarga un',
  'planner.copy.your_graphics_card_has_room_for_370164':
    'Tu tarjeta gráfica tiene espacio para',
  'planner.copy.your_plan_sample_records_and_settings_stay_in_this_brow_9a50e6':
    'Tu plan, registros de ejemplo y ajustes permanecen en esta sesión del navegador de forma predeterminada. Las conversaciones y los borradores de contacto o solicitudes permanecen en la sesión de la pestaña actual.',
  'planner.copy.your_recipes_theme_layout_and_customised_pages_travel_t_953840':
    'Tus recetas, tema, disposición y páginas personalizadas viajan juntos como un recetario. Los registros de ejemplo permanecen en esta vista previa.',
  'planner.copy.your_selection_7c6640': 'Tu selección',
  'planner.copy.and_starts_it_about_95225a': 'y la inician. Aproximadamente',
  'planner.copy.by_a7e2d2': 'por',
  'planner.copy.cookbook_ec134b': 'recetario',
  'planner.copy.fields_bfe5d6': 'campos',
  'planner.copy.generated_surfaces_c33bbb': 'interfaces generadas',
  'planner.copy.help_106a58': 'ayuda',
  'planner.copy.help_smrt_planner_b7617e': 'ayuda · planificador smrt',
  'planner.copy.in_the_browser_with_no_key_26c1b8':
    'en el navegador sin clave.',
  'planner.copy.internal_models_closed_no_generated_surfaces_a396a7':
    'modelos internos · cerrados: sin interfaces generadas',
  'planner.copy.is_ready_17f558': 'está listo.',
  'planner.copy.list_create_edit_and_delete_views_for_055f7c':
    'vistas para listar, crear, editar y eliminar para',
  'planner.copy.models_8abbab': 'modelos ·',
  'planner.copy.needs_it_dc9fb6': 'lo necesita.',
  'planner.copy.of_28391d': 'de',
  'planner.copy.of_graphics_memory_use_wi_fi_on_a_metered_connection_653556':
    'de memoria gráfica. Usa Wi-Fi si tu conexión tiene datos limitados.',
  'planner.copy.on_the_file_003ea7': 'en el archivo.',
  'planner.copy.options_a793ab': 'opciones',
  'planner.copy.options_smrt_planner_60211f': 'opciones · planificador smrt',
  'planner.copy.plumbing_864b24': 'infraestructura',
  'planner.copy.printed_it_ends_in_d67ae3': 'impresa (termina en',
  'planner.copy.puts_its_one_time_token_in_a_file_other_programs_on_thi_9c836c':
    'guarda su token de un solo uso en un archivo que otros programas de este equipo pueden leer, por lo que el planificador no lo usa. Actualiza',
  'planner.copy.records_live_inside_their_parent_record_open_one_of_1a6f51':
    'los registros se encuentran dentro de su registro principal. Abre uno de:',
  'planner.copy.set_up_cff454': 'configurado.',
  'planner.copy.speech_model_to_talk_to_the_assistant_b4e65c':
    'modelo de voz para hablar con el asistente?',
  'planner.copy.table_switch_fields_on_or_off_and_set_their_label_help__0fb9ba':
    'tabla. Activa o desactiva campos y configura su etiqueta, ayuda, valor predeterminado y orden. Se guarda como políticas de campos.',
  'planner.copy.the_project_059df4': 'el proyecto',
  'planner.copy.to_download_once_needs_5c981a':
    'para descargar una vez; necesita',
  'planner.copy.to_the_address_to_turn_them_off_7ae184':
    'a la dirección para desactivarlos.',
  'planner.copy.with_the_smrt_cli_7dbe6d': 'con la CLI de smrt',
  'planner.copy.yet_f55f49': 'todavía.',
  'planner.copy.from_6c534b': '· de',
  'planner.copy.smrt_planner_347cc7': '· planificador smrt',
  'planner.copy.back_to_theme_9146ee': '← Volver al tema',
  'planner.copy.none_declared_144c6e': ' (ninguno declarado)',
  'planner.copy.a_line_s_amount_is_what_the_customer_pays_tax_is_part_o_24d409':
    'El importe de una línea es lo que paga el cliente; el impuesto forma parte de él.',
  'planner.copy.add_at_least_one_value_to_sell_such_as_a_size_or_a_colo_830997':
    'Añade al menos un valor para vender, como una talla o un color.',
  'planner.copy.add_to_my_app_bc6013': 'Añadir a mi aplicación',
  'planner.copy.advanced_styles_692f0c': 'Estilos avanzados',
  'planner.copy.auto_028624': 'Automático',
  'planner.copy.back_to_list_5da8f7': 'Volver a la lista',
  'planner.copy.bright_all_the_time_445aba': 'Claro en todo momento',
  'planner.copy.build_bdd254': 'Crear',
  'planner.copy.comfortable_459a23': 'Cómoda',
  'planner.theme.density.compact': 'Compacta',
  'planner.copy.command_copied_35e1ed': 'Comando copiado.',
  'planner.copy.copied_8d525e': 'Copiado',
  'planner.copy.copying_is_not_available_here_the_text_is_selected_pres_30bd23':
    'Aquí no se puede copiar. El texto está seleccionado: pulsa Ctrl+C (Cmd+C en Mac) para copiarlo.',
  'planner.copy.could_not_read_image_529969': 'No se pudo leer la imagen.',
  'planner.copy.could_not_save_4ff8fa': 'No se pudo guardar.',
  'planner.copy.created_d70b9e': 'Creado',
  'planner.copy.customer_bf3763': 'Cliente',
  'planner.copy.dark_60acc5': 'Oscuro',
  'planner.copy.details_45989d': 'Detalles',
  'planner.copy.dim_all_the_time_f4ded3': 'Oscuro en todo momento',
  'planner.copy.download_d6eafe': 'Descargar',
  'planner.copy.downloaded_load_it_to_start_e1a495':
    'Descargado. Cárgalo para empezar.',
  'planner.copy.downloading_37b345': 'Descargando',
  'planner.copy.downloading_speech_model_73d17d':
    'Descargando el modelo de voz',
  'planner.copy.due_on_receipt_7bd760': 'Pago al recibir',
  'planner.copy.edit_custom_css_for_your_app_5cf181':
    'Editar el CSS personalizado de tu aplicación',
  'planner.copy.examples_customers_can_only_book_a_class_if_their_waive_9b0bcd':
    'Ejemplos:\n- Los clientes solo pueden reservar una clase si han firmado su exención.\n- Envía un mensaje a Slack cuando se pague un pedido de más de 500 $.\n- El personal ve su propio horario; los responsables ven el de todos.',
  'planner.copy.extra_large_cc1691': 'Extragrande',
  'planner.copy.full_008dac': 'Completo',
  'planner.copy.host_model_f664ed': 'Modelo del anfitrión',
  'planner.copy.in_your_app_4b1c38': 'En tu aplicación',
  'planner.copy.in_browser_model_webllm_2e33bc':
    'Modelo en el navegador (WebLLM)',
  'planner.copy.it_is_already_on_this_device_0908e5':
    'Ya está en este dispositivo.',
  'planner.copy.kept_only_in_this_tab_until_reload_c19795':
    'Solo se conserva en esta pestaña hasta recargarla',
  'planner.copy.kind_f5387f': 'Tipo',
  'planner.copy.large_ab8054': 'Grande',
  'planner.copy.layout_a51190': 'Disposición',
  'planner.copy.light_dbcd5e': 'Claro',
  'planner.copy.load_8a6bdb': 'Cargar',
  'planner.copy.manual_planning_93d366': 'Planificación manual',
  'planner.copy.medium_8e588c': 'Mediano',
  'planner.copy.more_d47d7c': 'Más',
  'planner.copy.name_dcd1d5': 'Nombre',
  'planner.copy.needs_the_downloaded_speech_model_cafcd3':
    'Necesita el modelo de voz descargado.',
  'planner.copy.net_15_85758f': 'A 15 días',
  'planner.copy.net_30_7423c0': 'A 30 días',
  'planner.copy.net_60_804bac': 'A 60 días',
  'planner.copy.new_customer_403db2': 'Nuevo cliente',
  'planner.copy.new_vendor_30043a': 'Nuevo proveedor',
  'planner.copy.not_downloaded_efb2b9': 'Sin descargar.',
  'planner.copy.nothing_was_saved_2a100b': 'No se guardó nada.',
  'planner.copy.off_ca7981': 'Desactivado',
  'planner.copy.optional_59be71': 'Opcional',
  'planner.copy.options_reset_to_the_recipe_defaults_e6e0a2':
    'Opciones restablecidas a los valores predeterminados de la receta.',
  'planner.copy.options_saved_the_views_below_use_them_6f1e1b':
    'Opciones guardadas. Las vistas de abajo las usan.',
  'planner.copy.overview_d4b1ea': 'Resumen',
  'planner.copy.price_93c91c': 'Precio',
  'planner.copy.product_fb9ef8': 'Producto',
  'planner.copy.products_4edc8b': 'Productos',
  'planner.copy.project_reset_start_a_new_plan_whenever_you_are_ready_a98a8e':
    'Proyecto restablecido. Empieza un nuevo plan cuando quieras.',
  'planner.copy.prompt_copied_76091b': 'Instrucciones copiadas.',
  'planner.copy.remove_c3812f': 'Eliminar',
  'planner.copy.required_4850b1': 'Obligatorio',
  'planner.copy.send_to_kitchen_7b6618': 'Enviar a Kitchen',
  'planner.copy.sending_to_kitchen_6ae72f': 'Enviando a Kitchen…',
  'planner.copy.simple_3fee95': 'Sencillo',
  'planner.copy.small_526329': 'Pequeño',
  'planner.copy.standard_ef6691': 'Estándar',
  'planner.copy.stock_d5cade': 'Existencias',
  'planner.copy.stored_only_in_this_browser_ab2b5f':
    'Se guarda solo en este navegador',
  'planner.copy.styles_3626e7': 'Estilos',
  'planner.copy.tax_is_added_on_top_of_each_line_s_amount_bd0107':
    'El impuesto se añade al importe de cada línea.',
  'planner.copy.testing_407b7a': 'Probando…',
  'planner.copy.the_action_could_not_finish_try_again_7a01dd':
    'No se pudo completar la acción. Inténtalo de nuevo.',
  'planner.copy.the_export_action_could_not_finish_try_again_bb5b4b':
    'No se pudo completar la exportación. Inténtalo de nuevo.',
  'planner.copy.the_file_could_not_be_read_f60f47':
    'No se pudo leer el archivo.',
  'planner.copy.the_model_1ba70b': 'El modelo',
  'planner.copy.the_previous_plan_could_not_be_recovered_its_saved_copy_9ee082':
    'No se pudo recuperar el plan anterior. Su copia guardada se conserva.',
  'planner.copy.the_previous_saved_copy_could_not_be_removed_please_try_1a5bfc':
    'No se pudo eliminar la copia anterior guardada. Inténtalo de nuevo.',
  'planner.copy.the_project_could_not_be_fully_reset_please_try_again_04335c':
    'No se pudo restablecer completamente el proyecto. Inténtalo de nuevo.',
  'planner.copy.theme_efb52e': 'Tema',
  'planner.copy.this_cookbook_has_custom_css_waiting_for_your_approval_723ba0':
    'Este recetario tiene CSS personalizado pendiente de tu aprobación',
  'planner.copy.this_site_s_server_d92c0e': 'El servidor de este sitio',
  'planner.copy.touch_69f689': 'Táctil',
  'planner.copy.try_again_d8b839': 'Reintentar',
  'planner.copy.turn_on_5a1f09': 'Activar',
  'planner.copy.turning_on_fbd70a': 'Activando',
  'planner.copy.turning_on_voice_typing_f67e98': 'Activando el dictado',
  'planner.copy.untitled_product_6b2a3e': 'Producto sin título',
  'planner.copy.updated_3a5ecc': 'Actualizado',
  'planner.copy.use_this_cookbook_d43d4e': '¿Usar este recetario?',
  'planner.copy.vendor_f8aa82': 'Proveedor',
  'planner.copy.you_chose_the_downloadable_model_6842fc':
    'Has elegido el modelo descargable.',
  'planner.copy.your_browser_can_t_do_voice_typing_on_its_own_30c2e3':
    'Tu navegador no puede dictar por sí solo.',
  'planner.copy.your_model_941e13': 'Tu modelo',
  'planner.copy.your_storage_preference_could_not_be_changed_your_exist_42a4b5':
    'No se pudo cambiar tu preferencia de almacenamiento. Tu plan existente se conserva.',
  'planner.copy.the_address_above_1e3bed': 'la dirección de arriba',
  'planner.copy.unknown_package_0d5a06': 'paquete desconocido',
  'planner.copy.value1_hidden_7ef88a': ' ({value1} ocultos)',
  'planner.copy.in_value1_935a17': ' en {value1}',
  'planner.copy.with_value1_for_each_f22c20': ', con {value1} para cada uno',
  'planner.copy.add_a_value1_1c8975': 'Añadir {value1}',
  'planner.copy.add_image_for_value1_e0c780': 'Añadir imagen de {value1}',
  'planner.copy.add_value1_to_my_app_d200c3': 'Añadir {value1} a mi aplicación',
  'planner.copy.added_value1_and_the_packages_it_needs_value2_dc719d':
    'Se ha añadido {value1} junto con los paquetes que necesita: {value2}.',
  'planner.copy.added_value1_to_the_menu_3a9dd1':
    'Se ha añadido {value1} al menú.',
  'planner.copy.added_value1_069f3d': 'Se ha añadido {value1}.',
  'planner.copy.default_value_for_value1_04a958':
    'Valor predeterminado de {value1}',
  'planner.copy.delete_value1_ff5250': 'Eliminar {value1}',
  'planner.copy.edit_value1_b3cfc6': 'Editar {value1}',
  'planner.copy.expose_value1_over_value2_value3_e295f8':
    'Exponer {value1} mediante {value2}{value3}',
  'planner.copy.help_text_for_value1_3cf299': 'Texto de ayuda de {value1}',
  'planner.copy.imported_value1_value2_1fe733':
    'Se ha importado {value1}.{value2}',
  'planner.copy.importing_replaces_value1_with_value2_3a3118':
    'La importación sustituye {value1} por {value2}.',
  'planner.copy.in_your_app_needed_by_value1_32530d':
    'En tu aplicación (lo necesita {value1})',
  'planner.copy.include_value1_in_my_app_4c7f5d':
    'Incluir {value1} en mi aplicación',
  'planner.copy.label_for_value1_a6750e': 'Etiqueta de {value1}',
  'planner.copy.new_value1_e9bc6e': 'Nuevo: {value1}',
  'planner.copy.no_tax_reported_as_value1_376b6c':
    'Sin impuesto, declarado como {value1}',
  'planner.copy.options_for_value1_82d262': 'Opciones de {value1}',
  'planner.copy.order_of_value1_45ffc0': 'Orden de {value1}',
  'planner.copy.remove_value1_needed_by_value2_8a75a4':
    'Eliminar {value1} (lo necesita {value2})',
  'planner.copy.remove_value1_from_my_app_d7d92b':
    'Eliminar {value1} de mi aplicación',
  'planner.copy.removed_value1_from_the_menu_bdc79b':
    'Se ha eliminado {value1} del menú.',
  'planner.copy.removed_value1_fa1912': 'Se ha eliminado {value1}.',
  'planner.copy.use_field_value1_value2_7e90c7': 'Usar campo {value1}{value2}',
  'planner.copy.use_the_value1_cookbook_c85aab': '¿Usar el recetario {value1}?',
  'planner.copy.view_value1_2efb65': 'Ver {value1}',
  'planner.copy.why_value1_19dcab': '¿Por qué {value1}?',
  'planner.copy.combination_5f3258': 'combinación',
  'planner.copy.combinations_3de1a9': 'combinaciones',
  'planner.copy.feature_2ad562': 'función',
  'planner.copy.features_5b8a8b': 'funciones',
  'planner.copy.image_6105d6': 'imagen',
  'planner.copy.images_21b2ee': 'imágenes',
  'planner.copy.one_of_value1_95bdef': 'uno de {value1}',
  'planner.copy.recipes_63b8bd': 'recetas',
  'planner.copy.record_70ce87': 'registro',
  'planner.copy.run_acba25': 'se ejecutan',
  'planner.copy.runs_1f64ff': 'se ejecuta',
  'planner.copy.you_bb0347': 'tú',
  'planner.copy.value1_added_value2_menu_sections_explore_them_in_the_l_cc9f81':
    '{value1} ha añadido {value2} secciones al menú. Explóralas en la barra lateral izquierda.',
  'planner.copy.value1_features_3043eb': 'Funciones de {value1}',
  'planner.copy.value1_fields_3ed901': 'Campos de {value1}',
  'planner.copy.value1_help_fb3089': 'Ayuda de {value1}',
  'planner.copy.value1_options_1b7ef3': 'Opciones de {value1}',
  'planner.copy.value1_options_and_help_2665da': 'Opciones y ayuda de {value1}',
  'planner.copy.value1_overview_6f6ccf': 'Resumen de {value1}',
  'planner.copy.value1_recipes_51c9e0': 'Recetas de {value1}',
  'planner.copy.value1_value2_feature_25e479': 'Función {value2} de {value1}',
  'planner.copy.value1_providers_9103d0': '{value1}: proveedores',
  'planner.copy.value1_reasons_9ce836': '{value1}: motivos',
  'planner.copy.value1_what_you_get_88507e': '{value1}: lo que obtienes',
  'planner.copy.think_inference_off_f10cd2': 'Pensar: inferencia desactivada',
  'planner.copy.think_server_30838c': 'Pensar: servidor',
  'planner.copy.think_your_own_model_not_connected_c5b5c8':
    'Pensar: tu modelo no está conectado',
  'planner.copy.in_browser_0f1293': 'En el navegador',
  'planner.copy.think_unavailable_this_browser_has_no_webgpu_6969b2':
    'Pensar: no disponible, este navegador no dispone de WebGPU',
  'planner.copy.think_not_set_up_1d6c42': 'Pensar: sin configurar',
  'planner.copy.hear_unavailable_this_browser_has_no_microphone_access_ad3f9c':
    'Escuchar: no disponible, este navegador no tiene acceso al micrófono',
  'planner.copy.hear_voice_typing_ready_using_your_browser_594b55':
    'Escuchar: dictado listo, con tu navegador',
  'planner.copy.hear_voice_typing_ready_using_the_downloaded_model_c2ec15':
    'Escuchar: dictado listo, con el modelo descargado',
  'planner.copy.hear_downloading_the_speech_model_cf0d52':
    'Escuchar: descargando el modelo de voz',
  'planner.copy.hear_not_set_up_c5e96b': 'Escuchar: sin configurar',
  'planner.copy.speak_unavailable_this_browser_has_no_speech_synthesis_995fb8':
    'Hablar: no disponible, este navegador no dispone de síntesis de voz',
  'planner.copy.speak_reading_replies_aloud_with_browser_voices_95b787':
    'Hablar: leyendo respuestas con las voces del navegador',
  'planner.copy.speak_not_switched_on_72b5cf': 'Hablar: desactivado',
  'planner.copy.your_model_value1_abcbfe': 'Tu modelo: {value1}',
  'planner.copy.think_value1_89b57c': 'Pensar: {value1}',
  'planner.copy.think_value1_ready_176569': 'Pensar: {value1} listo',
  'planner.copy.think_value1_loading_value2_5931b0':
    'Pensar: {value1} cargando, {value2}%',
  'planner.copy.think_value1_downloaded_not_loaded_0bb5c0':
    'Pensar: {value1} descargado, sin cargar',
  'planner.copy.inference_is_off_planning_validation_and_export_still_w_10322b':
    'La inferencia está desactivada. La planificación, la validación y la exportación siguen funcionando sin un modelo.',
  'planner.copy.your_messages_and_a_short_summary_of_your_plan_go_to_th_33a8c1':
    'Tus mensajes y un breve resumen de tu plan se envían al servidor de este sitio. El dictado y la lectura en voz alta permanecen en este dispositivo.',
  'planner.copy.your_messages_and_a_short_summary_of_your_plan_go_to_th_0e4949':
    'Tus mensajes y un breve resumen de tu plan solo se envían al punto de conexión del modelo que elijas. El dictado y la lectura en voz alta permanecen en este dispositivo.',
  'planner.copy.everything_runs_on_this_device_nothing_you_type_or_say__0326a0':
    'Todo se ejecuta en este dispositivo. Nada de lo que escribes o dices sale de la página.',
  'planner.copy.match_the_surrounding_app_864f63':
    'Seguir la aplicación anfitriona',
  'planner.copy.follow_this_device_78fc57': 'Seguir este dispositivo',
  'planner.copy.yes_85a39a': 'Sí',
  'planner.copy.no_1ea442': 'No',
  'planner.copy.count_record_77c48a': '{count} registro',
  'planner.copy.count_records_8ebc75': '{count} registros',
  'planner.copy.count_feature_1f60f8': '{count} función',
  'planner.copy.count_features_393c40': '{count} funciones',
  'planner.copy.count_image_bd7307': '{count} imagen',
  'planner.copy.count_images_8848e3': '{count} imágenes',
  'planner.copy.count_combination_4f7c95': '{count} combinación',
  'planner.copy.count_combinations_8e73d1': '{count} combinaciones',
  'planner.copy.required_e68d8d': ' (obligatorio)',
  'planner.copy.locked_d990ae': ' (bloqueado)',
  'planner.copy.50_deposit_balance_on_completion_afc864':
    'Depósito del 50 %, saldo al finalizar',
  'planner.copy.none_552e42': '(ninguno)',
  'planner.copy.about_size_gb_81b04f': 'aproximadamente {size} GB',
  'planner.copy.about_size_mb_f7f871': 'aproximadamente {size} MB',
  'planner.copy.size_bytes_6a73dc': '{size} bytes',
  'planner.copy.size_kb_9d5d72': '{size} KB',
  'planner.copy.add_the_name_cookbook_17b671': 'Añadir el recetario {name}',
  'planner.copy.qwen3_1_7b_recommended_8a2c7c': 'Qwen3 1.7B (recomendado)',
  'planner.copy.llama_3_2_1b_smallest_306fd0': 'Llama 3.2 1B (el más pequeño)',
  'planner.copy.qwen3_4b_smarter_larger_53946e':
    'Qwen3 4B (más capaz y más grande)',
  'planner.copy.accurate_and_still_quick_best_for_talking_as_you_go_def_2aa938':
    'Preciso y rápido, ideal para hablar de forma continua (predeterminado)',
  'planner.copy.fastest_less_accurate_8e6abd': 'El más rápido, menos preciso',
  'planner.copy.english_the_original_choice_59d0f6':
    'Inglés, la opción original',
  'planner.copy.live_b64ac0': 'En directo',
  'planner.copy.mock_7dacd2': 'Simulado',
  'planner.copy.sample_95a2f1': 'Ejemplo',
  'planner.copy.runs_for_real_in_your_browser_b50cda':
    'Se ejecuta de verdad en tu navegador.',
  'planner.copy.runs_in_your_browser_but_a_provider_is_faked_d0eaa8':
    'Se ejecuta en tu navegador, pero un proveedor es simulado.',
  'planner.copy.shows_sample_data_only_it_cannot_reach_what_it_needs_c0a81a':
    'Solo muestra datos de ejemplo; no puede acceder a lo que necesita.',
  'planner.copy.needs_a_server_which_this_browser_only_demo_does_not_ha_30634a':
    'Necesita un servidor, del que esta demostración del navegador no dispone.',
  'planner.copy.language_model_fd1c91': 'Modelo de lenguaje',
  'planner.copy.email_969ccb': 'Correo electrónico',
  'planner.copy.file_storage_879ebf': 'Almacenamiento de archivos',
  'planner.copy.text_messages_512662': 'Mensajes de texto',
  'planner.copy.payments_632e1c': 'Pagos',
  'planner.copy.shell_widget_f450cf': 'Widget de la aplicación',
  'planner.copy.page_0a30a8': 'Página',
  'planner.copy.settings_panel_a5b272': 'Panel de ajustes',
  'planner.copy.playground_a6273f': 'Área de pruebas',
  'planner.copy.try_it_fe6951': 'Probar',
  'planner.copy.overview_widget_ecec2e': 'Widget de resumen',
  'planner.copy.list_and_form_dcac11': 'Lista y formulario',
  'planner.copy.records_only_3a32aa': 'Solo registros',
  'planner.copy.people_only_agents_cannot_read_this_d5fdc3':
    'Solo personas; los agentes no pueden leer esto.',
  'planner.copy.its_package_builds_for_a_browser_7ae7ac':
    'Su paquete se compila para el navegador.',
  'planner.copy.its_package_does_not_build_for_a_browser_yet_1f2d08':
    'Su paquete aún no se compila para el navegador',
  'planner.copy.and_is_tracked_in_issues_ff5fcc': 'y se sigue en {issues}',
  'planner.copy.you_08b041': 'Tú',
  'planner.copy.a_key_is_only_sent_over_https_or_to_this_computer_use_a_7b216d':
    'Una clave solo se envía mediante https o a este equipo. Usa una dirección https.',
  'planner.copy.an_edit_is_already_pending_your_additional_draft_is_pre_1fd7ba':
    'Ya hay una edición pendiente. Tu borrador adicional se conserva.',
  'planner.copy.connect_your_model_on_the_ai_page_first_then_i_can_help_663a4d':
    'Conecta primero tu modelo en la página de IA para que pueda ayudarte. Las tarjetas del planificador funcionan sin él.',
  'planner.copy.could_not_connect_63306d': 'No se pudo conectar.',
  'planner.copy.could_not_set_it_up_3b1271': 'No se pudo configurar.',
  'planner.copy.custom_openai_compatible_endpoint_7eab6c':
    'Punto de conexión personalizado compatible con OpenAI',
  'planner.copy.download_a_model_first_then_i_can_help_the_cards_on_the_71875e':
    'Descarga primero un modelo para que pueda ayudarte. Las tarjetas del planificador funcionan sin él.',
  'planner.copy.enter_a_key_first_9f33e6': 'Introduce primero una clave.',
  'planner.copy.enter_an_http_s_address_and_a_model_first_8b0f75':
    'Introduce primero una dirección http(s) y un modelo.',
  'planner.copy.help_me_plan_my_app_a238ed':
    'Ayúdame a planificar mi aplicación',
  'planner.copy.help_me_plan_my_app_ask_me_what_my_business_needs_befor_212364':
    'Ayúdame a planificar mi aplicación. Pregúntame qué necesita mi negocio antes de añadir recetas.',
  'planner.copy.help_me_work_out_what_my_business_app_should_track_ask__1b0f2f':
    'Ayúdame a decidir qué debe registrar mi aplicación de negocio. Pregúntame primero sobre mi negocio.',
  'planner.copy.inference_is_off_the_cards_on_the_planner_page_work_wit_a072a6':
    'La inferencia está desactivada. Las tarjetas del planificador funcionan sin ella.',
  'planner.copy.kitchen_did_not_return_a_plan_snapshot_33d58a':
    'Kitchen no devolvió una instantánea del plan.',
  'planner.copy.kitchen_rejected_this_edit_your_draft_is_preserved_belo_a5e389':
    'Kitchen rechazó esta edición. Tu borrador se conserva abajo; descártalo para seguir editando.',
  'planner.copy.kitchen_returned_a_different_plan_9a979b':
    'Kitchen devolvió un plan diferente.',
  'planner.copy.kitchen_updated_the_plan_while_you_were_editing_your_dr_cce436':
    'Kitchen actualizó el plan mientras lo editabas. Tu borrador se conserva; descártalo para seguir editando.',
  'planner.copy.not_ready_yet_a5a7fc': 'Aún no está listo.',
  'planner.copy.ollama_on_this_computer_13fa12': 'Ollama (en este equipo)',
  'planner.copy.ollama_only_answers_pages_it_trusts_start_it_with_ollam_bd5617':
    'Ollama solo responde a páginas de confianza. Inícialo con OLLAMA_ORIGINS configurado para este sitio, por ejemplo OLLAMA_ORIGINS=https://your-site.example ollama serve (en macOS: launchctl setenv OLLAMA_ORIGINS https://your-site.example y después reinicia Ollama). Una página servida desde http://localhost no necesita cambios.',
  'planner.copy.only_one_host_backed_planner_may_be_mounted_in_this_doc_3b07a1':
    'Solo se puede montar un planificador respaldado por un anfitrión en este documento.',
  'planner.copy.openai_accepts_calls_from_web_pages_when_the_request_ca_751723':
    'OpenAI acepta llamadas de páginas web cuando la solicitud incluye una clave. Usa una clave restringida con un límite de gasto bajo: cualquiera con acceso a este perfil del navegador puede leerla.',
  'planner.copy.openrouter_accepts_calls_from_any_web_page_so_no_setup__fe937a':
    'OpenRouter acepta llamadas de cualquier página web, por lo que no necesita configuración. Usa una clave con un límite de gasto.',
  'planner.copy.page_customisations_overviews_are_not_kept_by_this_host_e7941c':
    'Este anfitrión no conserva las personalizaciones de páginas (vistas generales), por lo que se han descartado.',
  'planner.copy.starting_aeed4d': 'Iniciando',
  'planner.copy.the_assistant_is_not_available_right_now_the_cards_on_t_287cae':
    'El asistente no está disponible en este momento. Las tarjetas del planificador funcionan sin él.',
  'planner.copy.the_cookbook_exposure_must_be_an_object_2418be':
    'El campo "exposure" del recetario debe ser un objeto.',
  'planner.copy.the_cookbook_features_must_be_a_list_of_model_names_a7b7b0':
    'El campo "features" del recetario debe ser una lista de nombres de modelos.',
  'planner.copy.the_cookbook_overviews_must_be_an_object_659c32':
    'El campo "overviews" del recetario debe ser un objeto.',
  'planner.copy.the_cookbook_policies_must_be_a_list_691fc8':
    'El campo "policies" del recetario debe ser una lista.',
  'planner.copy.the_cookbook_recipes_must_be_a_list_of_recipe_ids_db26c2':
    'El campo "recipes" del recetario debe ser una lista de identificadores de recetas.',
  'planner.copy.the_cookbook_specs_must_be_a_string_abb567':
    'El campo "specs" del recetario debe ser una cadena de texto.',
  'planner.copy.the_cookbook_theme_must_be_an_object_c682c6':
    'El campo "theme" del recetario debe ser un objeto.',
  'planner.copy.the_cookbook_version_must_be_a_whole_number_14819a':
    'El campo "version" del recetario debe ser un número entero.',
  'planner.copy.the_kitchen_could_not_be_reached_is_smrt_kitchen_still__3681c7':
    'No se pudo contactar con Kitchen. ¿Sigue ejecutándose `smrt kitchen`?',
  'planner.copy.the_saved_key_was_entered_for_another_address_enter_it__9ec0e4':
    'La clave guardada se introdujo para otra dirección. Introdúcela de nuevo para esta.',
  'planner.copy.the_server_must_answer_the_browser_s_cors_preflight_all_f9dd09':
    'El servidor debe responder a la comprobación CORS previa del navegador: permite el origen de este sitio, las cabeceras "authorization" y "content-type" y los métodos POST y OPTIONS.',
  'planner.copy.the_theme_custom_must_be_an_object_c6fd09':
    'El campo "custom" del tema debe ser un objeto.',
  'planner.copy.the_theme_colorscheme_must_be_light_dark_or_system_76ef5f':
    'El campo colorScheme del tema debe ser light, dark o system.',
  'planner.copy.the_theme_custom_primary_must_be_a_hex_colour_like_c241_edcd07':
    'El color primary personalizado del tema debe ser hexadecimal, como #c2410c.',
  'planner.copy.the_theme_customcss_is_too_long_65_536_characters_maxim_f2e4b7':
    'El campo customCss del tema es demasiado largo (máximo de 65 536 caracteres).',
  'planner.copy.the_theme_customcss_must_be_a_string_c48d94':
    'El campo customCss del tema debe ser una cadena de texto.',
  'planner.copy.this_file_is_not_a_valid_cookbook_3dd074':
    'Este archivo no es un recetario válido.',
  'planner.copy.this_file_is_not_valid_json_1f109b':
    'Este archivo no es JSON válido.',
  'planner.copy.this_is_not_a_cookbook_expected_a_json_object_f77d66':
    'Esto no es un recetario: se esperaba un objeto JSON.',
  'planner.copy.this_is_not_a_cookbook_it_has_no_version_091585':
    'Esto no es un recetario: falta "version".',
  'planner.copy.this_is_not_a_cookbook_its_schema_is_not_a_cookbook_sch_a8d35e':
    'Esto no es un recetario: su "$schema" no es un esquema de recetario que este planificador conozca.',
  'planner.copy.unknown_cookbook_ab53db': 'Recetario desconocido.',
  'planner.copy.what_should_my_app_track_fb0efb':
    '¿Qué debe registrar mi aplicación?',
  'planner.copy.could_not_reach_the_endpoint_is_it_running_and_does_it__931179':
    'no se pudo contactar con el punto de conexión. ¿Está en marcha y permite el acceso desde esta página (CORS)?',
  'planner.copy.add_your_app_styles_here_9f6762':
    '/* Añade aquí los estilos de tu aplicación */',
  'planner.copy.build_it_5e3832': 'Crear',
  'planner.copy.build_it_prepares_your_current_plan_and_conversation_fo_338fde':
    'Crear prepara tu plan y conversación actuales para el siguiente paso de creación.',
  'planner.copy.export_opens_the_cookbook_download_and_prompt_options_f_93ea95':
    'Exportar abre las opciones de descarga del recetario e instrucciones para tu plan actual.',
  'planner.copy.the_chef_hat_opens_cookbooks_recipes_theme_and_settings_30f070':
    'El gorro de chef abre Recetarios, Recetas, Tema y Ajustes para planificar tu aplicación.',
  'planner.copy.specs_holds_anything_your_app_must_also_do_beyond_its_f_bb589f':
    'Especificaciones recoge todo lo que tu aplicación también debe hacer más allá de sus funciones.',
  'planner.copy.styles_changes_how_your_app_looks_theme_and_settings_814e4c':
    'Estilos cambia el aspecto de tu aplicación: tema y ajustes.',
  'planner.copy.edit_lets_you_rearrange_the_menu_and_page_layout_in_the_66ebe4':
    'Editar permite reorganizar el menú y la disposición de las páginas en el planificador.',
  'planner.copy.arrival_guidance_was_already_shown_72131c':
    'La guía de bienvenida ya se ha mostrado.',
  'planner.copy.no_new_visible_menu_item_was_added_f069c3':
    'No se añadió ninguna entrada visible nueva al menú.',
  'planner.copy.guidance_is_no_longer_active_dbca8f':
    'La guía ya no está activa.',
  'planner.copy.the_actual_guide_target_is_not_available_7f9ad6':
    'El destino de la guía no está disponible.',
  'planner.copy.the_actual_guide_target_is_not_visible_4c16f8':
    'El destino de la guía no es visible.',
  'planner.copy.dismiss_guidance_411f96': 'Cerrar guía',
  'planner.copy.find_item_under_section_in_the_planner_s_main_menu_bca17b':
    'Encontrarás {item} en {section} en el menú principal del planificador.',
  'planner.copy.open_cookbooks_f6e040': 'Abrir recetarios',
  'planner.copy.open_recipes_00b693': 'Abrir recetas',
  'planner.copy.browse_features_ca58e7': 'Explorar funciones',
  'planner.copy.open_layout_c231c2': 'Abrir disposición',
  'planner.copy.open_settings_3f9401': 'Abrir ajustes',
  'planner.copy.open_export_bcbbed': 'Abrir exportación',
  'planner.copy.add_a_feature_ad1a02': 'Añadir una función',
  'planner.copy.add_name_2cc06c': 'Añadir {name}',
  'planner.copy.report_on_source_8e09ee': 'Informe de {source}',
  'planner.copy.source_by_month_49df4c': '{source} por mes',
  'planner.copy.source_totals_67b1a6': 'Totales de {source}',
  'planner.copy.header_left_side_bd1a82': 'cabecera, lado izquierdo',
  'planner.copy.header_middle_75831f': 'cabecera, centro',
  'planner.copy.header_right_side_d23f78': 'cabecera, lado derecho',
  'planner.copy.footer_left_side_9da56d': 'pie, lado izquierdo',
  'planner.copy.footer_middle_c55118': 'pie, centro',
  'planner.copy.footer_right_side_ddf940': 'pie, lado derecho',
  'planner.copy.left_sidebar_top_b58a02': 'barra lateral izquierda, arriba',
  'planner.copy.left_sidebar_bottom_243d8b': 'barra lateral izquierda, abajo',
  'planner.copy.right_sidebar_top_05c9e7': 'barra lateral derecha, arriba',
  'planner.copy.right_sidebar_bottom_ec8c82': 'barra lateral derecha, abajo',
  'planner.copy.sign_in_oauth_256c67': 'Inicio de sesión (OAuth)',
  'planner.copy.count_model_no_screens_of_their_own_ab1bae':
    '{count} modelo, sin pantallas propias',
  'planner.copy.count_models_no_screens_of_their_own_71f9bf':
    '{count} modelos, sin pantallas propias',
  'planner.copy.count_field_86a1e5': '{count} campo',
  'planner.copy.count_fields_38edde': '{count} campos',
  'planner.copy.billing_address_1f516a': 'Dirección de facturación',
  'planner.copy.clothing_5bea3a': 'Ropa',
  'planner.copy.clothing_item_ae8942': 'Prenda',
  'planner.copy.colors_88c45d': 'Colores',
  'planner.copy.contact_email_6d7fce': 'Correo de contacto',
  'planner.copy.contact_phone_07243f': 'Teléfono de contacto',
  'planner.copy.credit_limit_914a45': 'Límite de crédito',
  'planner.copy.customer_type_4ac86a': 'Tipo de cliente',
  'planner.copy.description_526e00': 'Descripción',
  'planner.copy.lead_time_days_e654c9': 'Plazo de entrega (días)',
  'planner.copy.minimum_order_c33ab9': 'Pedido mínimo',
  'planner.copy.notes_8a7525': 'Notas',
  'planner.copy.payment_terms_c81327': 'Condiciones de pago',
  'planner.copy.payout_addresses_b3039b': 'Direcciones de pago',
  'planner.copy.quantity_822bab': 'Cantidad',
  'planner.copy.shipping_address_37441a': 'Dirección de envío',
  'planner.copy.simple_product_29a19e': 'Producto sencillo',
  'planner.copy.sizes_74a397': 'Tallas',
  'planner.copy.status_920e41': 'Estado',
  'planner.copy.tax_id_b39071': 'Identificador fiscal',
  'planner.copy.tax_exempt_241d16': 'Exento de impuestos',
  'planner.copy.no_features_match_query_a92b3d':
    'Ninguna función coincide con «{query}».',
  'planner.copy.no_packages_match_query_a7c84d':
    'Ningún paquete coincide con «{query}».',
  'planner.copy.name_stays_on_while_by_needs_at_least_one_name_recipe_ee26e5':
    '{name} permanece activo mientras {by} necesite al menos una receta de {name}.',
  'planner.copy.name_stays_on_while_by_needs_it_8d6e2f':
    '{name} permanece activo mientras {by} lo necesite.',
  'planner.copy.recipe_is_the_last_group_recipe_on_and_by_needs_one_59f6bf':
    '{recipe} es la última receta activa de {group} y {by} necesita una.',
  'planner.copy.the_kitchen_answered_status_1db74a':
    'Kitchen respondió con el estado {status}.',
  'planner.copy.replace_95e154': 'Sustituir',
  'planner.copy.recover_plan_0c761a': 'Recuperar plan',
  'planner.copy.recovering_replaces_this_project_with_its_previous_cook_2d0730':
    'La recuperación sustituye este proyecto por su recetario, registros de ejemplo y ajustes anteriores. Se perderán las ediciones manuales actuales. No recupera conversaciones ni borradores de contacto o solicitudes.',
  'planner.copy.this_clears_your_plan_conversation_sample_records_manua_2d6ccc':
    'Esto borra tu plan, conversación, registros de ejemplo, ediciones manuales y borrador actual de creación. Se perderán las ediciones manuales. Se conservan tu preferencia de tema y los ajustes de identidad. Descarga primero el recetario si quieres una copia. Restablecer no puede retirar una solicitud que ya hayas enviado.',
  'planner.copy.label_is_required_760bcf': '{label} es obligatorio.',
  'planner.copy.cannot_save_yet_fields_is_required_5ae9d6':
    'No se puede guardar todavía: falta {fields}.',
  'planner.copy.cannot_save_yet_fields_are_required_411522':
    'No se puede guardar todavía: faltan {fields}.',
  'planner.copy.not_imported_value1_77dd96': ' No se ha importado: {value1}',
  'planner.copy.extra_records_you_added_one_at_a_time_798334':
    'Registros adicionales que has añadido de uno en uno.',
  'planner.copy.amount_due_666814': 'Importe pendiente',
  'planner.copy.count_recipe_367fc7': '{count} receta',
  'planner.copy.count_recipes_e776cf': '{count} recetas',
  'planner.copy.count_saved_option_eb0cb5': '{count} opción guardada',
  'planner.copy.count_saved_options_b279ac': '{count} opciones guardadas',
  'planner.copy.count_customised_page_40d8a4': '{count} página personalizada',
  'planner.copy.count_customised_pages_1a4527':
    '{count} páginas personalizadas',
  'planner.copy.count_custom_section_78ae4f': '{count} sección personalizada',
  'planner.copy.count_custom_sections_2c702c':
    '{count} secciones personalizadas',
  'planner.copy.count_shell_item_0b3952': '{count} elemento de la aplicación',
  'planner.copy.count_shell_items_1e3930': '{count} elementos de la aplicación',
  'planner.copy.brand_colour_color_3f9fe8': 'color de marca {color}',
  'planner.copy.preset_preset_3e735a': 'tema {preset}',
  'planner.theme.palette_named': 'paleta {palette}',
  'planner.copy.scheme_scheme_c6ede0': 'esquema {scheme}',
  'planner.copy.font_font_ec2f67': 'fuente {font}',
  'planner.copy.radius_corners_401bb1': 'esquinas {radius}',
  'planner.copy.touch_density_0cab85': 'densidad táctil',
  'planner.copy.contrast_contrast_c46f01': 'contraste {contrast}',
  'planner.copy.custom_css_236084': 'CSS personalizado',
  'planner.copy.count_hidden_1fa9e2': '{count} ocultos',
  'planner.copy.count_renamed_or_restyled_f8aab4':
    '{count} renombrados o con nuevo estilo',
  'planner.copy.count_moved_b109ac': '{count} movidos',
  'planner.copy.reordered_d06fe8': 'reordenado',
  'planner.copy.items_placed_cfcd31': '{items} colocados',
  'planner.copy.panel_settings_a4b6a8': 'ajustes de paneles',
  'planner.copy.model_record_854ef3': 'Registro de {model}',
  'planner.copy.surfaces_switched_off_10b7be': 'Interfaces desactivadas',
  'planner.copy.an_empty_cookbook_8d02d3': 'un recetario vacío',
  'planner.copy.a_theme_5e4548': 'un tema',
  'planner.copy.a_layout_dbf9c5': 'una disposición',
  'planner.copy.narrowed_surfaces_265b18': 'interfaces restringidas',
  'planner.copy.building_a_report_needs_the_planner_app_and_its_sample__8b9c84':
    'Para crear un informe se necesitan el planificador y sus registros de ejemplo; aparecerá en Informes.',
  'planner.copy.choose_one_of_the_options_f031e7': 'Elige una de las opciones.',
  'planner.copy.nothing_in_the_app_changed_bc4607':
    'No ha cambiado nada en la aplicación.',
  'planner.copy.plan_your_app_1c695e': 'Planifica tu aplicación',
  'planner.copy.stopped_f8ec77': 'Detenido.',
  'planner.copy.that_question_is_no_longer_open_ask_again_7b42f3':
    'Esa pregunta ya no está abierta. ¿Quieres preguntar de nuevo?',
  'planner.copy.the_app_changed_while_i_was_preparing_that_reply_i_have_dac947':
    'La aplicación cambió mientras preparaba esa respuesta. He conservado tus cambios más recientes y no he aplicado nada de esta respuesta. Inténtalo de nuevo.',
  'planner.copy.the_assistant_is_still_answering_e8aaed':
    'El asistente todavía está respondiendo.',
  'planner.copy.what_would_you_like_to_build_43083d': '¿Qué te gustaría crear?',
  'planner.copy.your_request_could_not_be_confirmed_please_retry_the_sa_beb65b':
    'No se pudo confirmar tu solicitud. Reintenta la misma solicitud.',
  'planner.copy.sorry_the_model_could_not_answer_detail_8ed9f1':
    'El modelo no pudo responder: {detail}',
  'planner.copy.i_run_a_bakery_3c612b': 'Tengo una panadería…',
  'planner.copy.the_assistant_settings_could_not_be_used_why_so_inferen_029a11':
    'No se pudieron usar los ajustes del asistente ({why}), por lo que la inferencia está desactivada. El planificador sigue funcionando manualmente.',
  'planner.copy.not_an_object_7ea2f3': 'no es un objeto',
  'planner.copy.inference_is_not_an_object_b6adb0':
    '"inference" no es un objeto',
  'planner.copy.unknown_mode_value_269266': 'modo desconocido "{value}"',
  'planner.copy.alternatives_must_be_unique_supported_modes_other_than__319a3f':
    'alternatives debe contener modos compatibles sin duplicados y distintos de mode',
  'planner.copy.credentialpersistence_must_be_local_or_memory_fe117c':
    'credentialPersistence debe ser "local" o "memory"',
  'planner.copy.host_mode_needs_host_endpoint_an_http_s_url_or_path_28e60e':
    'el modo host necesita host.endpoint, una URL http(s) o una ruta',
  'planner.copy.byo_presets_must_be_a_non_empty_valid_list_f29306':
    'byo.presets debe ser una lista válida no vacía',
  'planner.copy.it_is_not_valid_json_e98d94': 'no es JSON válido',
  'planner.copy.the_file_answered_status_6ae9c0':
    'el archivo respondió con el estado {status}',
  'planner.copy.connected_to_model_958cc7': 'Conectado a {model}.',
  'planner.copy.connected_to_model_but_it_sent_an_empty_reply_84d60f':
    'Conectado a {model}, pero envió una respuesta vacía.',
  'planner.copy.could_not_connect_detail_12743d':
    'No se pudo conectar: {detail}.',
  'planner.copy.could_not_connect_the_endpoint_refused_the_key_status_8e970e':
    'No se pudo conectar: el punto de conexión rechazó la clave ({status}).',
  'planner.copy.could_not_connect_the_endpoint_or_model_was_not_found_4_17755a':
    'No se pudo conectar: no se encontró el punto de conexión o el modelo (404); comprueba la dirección y el nombre del modelo.',
  'planner.copy.could_not_connect_the_endpoint_is_rate_limiting_you_429_1ae7d5':
    'No se pudo conectar: el punto de conexión limita la frecuencia de tus solicitudes (429).',
  'planner.copy.could_not_connect_the_endpoint_answered_status_74399f':
    'No se pudo conectar: el punto de conexión respondió con el estado {status}.',
  'planner.copy.the_endpoint_sent_no_reply_text_3fa7b4':
    'el punto de conexión no envió texto de respuesta',
  'planner.copy.the_address_is_not_a_valid_http_s_url_6bedd2':
    'la dirección no es una URL http(s) válida',
  'planner.copy.a_key_is_only_sent_over_https_or_to_this_computer_use_a_e42de1':
    'una clave solo se envía mediante https o a este equipo; usa una dirección https',
  'planner.copy.records_47a84e': 'Registros',
  'planner.copy.which_records_should_the_report_cover_ed36d0':
    '¿Qué registros debe incluir el informe?',
  'planner.copy.which_records_should_the_report_cover_add_a_recipe_with_668061':
    '¿Qué registros debe incluir el informe? Añade primero una receta con registros, como facturación.',
  'planner.copy.this_month_fd787e': 'Este mes',
  'planner.copy.last_month_b27e31': 'El mes pasado',
  'planner.copy.this_quarter_bfc63b': 'Este trimestre',
  'planner.copy.last_quarter_6e5ea9': 'El trimestre pasado',
  'planner.copy.this_year_985971': 'Este año',
  'planner.copy.last_year_582275': 'El año pasado',
  'planner.copy.all_time_9755c8': 'Todo el período',
  'planner.copy.i_could_not_read_value1_for_the_value2_report_can_you_s_a95ec2':
    'No pude interpretar {value1} para el informe de {value2}. ¿Puedes decirlo de nuevo?',
  'planner.copy.value1_have_no_amounts_to_total_should_i_count_them_ins_65c376':
    '{value1} no tiene importes que sumar. ¿Debo contar los registros en su lugar?',
  'planner.copy.which_amount_on_source_should_i_total_019ce4':
    '¿Qué importe de {source} debo sumar?',
  'planner.copy.which_amount_on_source_should_i_average_c1250d':
    '¿Qué importe de {source} debo promediar?',
  'planner.copy.which_amount_on_source_should_i_take_the_minimum_of_c6534e':
    '¿De qué importe de {source} debo obtener el mínimo?',
  'planner.copy.which_amount_on_source_should_i_take_the_maximum_of_3e7efc':
    '¿De qué importe de {source} debo obtener el máximo?',
  'planner.copy.which_amount_on_source_should_i_count_cb6cb4':
    '¿Qué importe de {source} debo contar?',
  'planner.copy.total_c9b3c3': 'Total',
  'planner.copy.amount_49e96d': 'Importe',
  'planner.copy.period_6e795d': 'Período',
  'planner.copy.which_period_should_the_value1_report_cover_ac6fbb':
    '¿Qué período debe incluir el informe de {value1}?',
  'planner.copy.value1_have_no_date_to_group_or_filter_by_should_the_re_c32a7f':
    '{value1} no tiene una fecha por la que agrupar o filtrar. ¿Debe el informe incluir todos los registros?',
  'planner.copy.date_99c40a': 'Fecha',
  'planner.copy.which_date_on_value1_should_the_report_use_2fa454':
    '¿Qué fecha de {value1} debe usar el informe?',
  'planner.copy.which_field_on_value1_should_value2_filter_value3_c7760d':
    '¿Qué campo de {value1} debe filtrar "{value2}": {value3}?',
  'planner.copy.what_amount_should_value1_be_compared_with_bccd5b':
    '¿Con qué importe se debe comparar {value1}?',
  'planner.copy.i_could_not_build_that_report_value1_what_should_it_sho_79a5e2':
    'No pude crear ese informe ({value1}). ¿Qué debe mostrar?',
  'planner.copy.value1_by_month_331c24': '{value1} por mes',
  'planner.copy.value1_by_week_058c09': '{value1} por semana',
  'planner.copy.value1_by_quarter_0f68f6': '{value1} por trimestre',
  'planner.copy.group_by_956a51': 'Agrupar por',
  'planner.copy.group_value1_by_b06bd4': 'Agrupar {value1} por…',
  'planner.copy.group_value1_by_what_b1dd0d': '¿Por qué debo agrupar {value1}?',
  'planner.copy.that_value_does_not_fit_source_detail_what_value_did_yo_d4a164':
    'Ese valor no es válido para {source} ({detail}). ¿Qué valor querías indicar?',
  'planner.copy.i_cannot_use_that_on_source_detail_what_should_the_repo_7f3545':
    'No puedo usar eso en {source} ({detail}). ¿Qué debe mostrar el informe en su lugar?',
  'planner.copy.here_is_a_preview_of_title_count_row_approve_it_to_save_5184ca':
    'Aquí tienes una vista previa de {title} ({count} fila). Apruébala para guardarla en Informes guardados.',
  'planner.copy.here_is_a_preview_of_title_count_rows_approve_it_to_sav_38b3be':
    'Aquí tienes una vista previa de {title} ({count} filas). Apruébala para guardarla en Informes guardados.',
  'planner.copy.i_went_with_option_reply_9d2b3b':
    'He elegido {option}. {reply}',
  'planner.copy.added_names_71d4d5': 'Se ha añadido {names}.',
  'planner.copy.names_adds_nothing_to_the_menu_14430d':
    '{names} no añade nada al menú.',
  'planner.copy.names_add_nothing_to_the_menu_1d8c76':
    '{names} no añaden nada al menú.',
  'planner.copy.removed_names_03bb02': 'Se ha eliminado {names}.',
  'planner.copy.kept_names_needed_ed09e8': 'Se conserva {names} (necesario).',
  'planner.copy.opened_label_968f56': 'Se ha abierto {label}.',
  'planner.copy.could_not_open_label_detail_d71ea4':
    'No se pudo abrir {label}: {detail}',
  'planner.copy.set_up_name_aba2e0': '¿Configurar {name}?',
  'planner.copy.the_server_s_command_was_refused_detail_2de817':
    'Se rechazó el comando {command} del servidor: {detail}',
  'planner.copy.this_is_an_interactive_demo_with_fictional_sample_recor_52cafc':
    'Esta es una demostración interactiva con registros de ejemplo ficticios. Abre {section} → {item}, selecciona un registro para editarlo o usa Nuevo para añadir uno propio.',
  'planner.copy.what_else_would_you_like_your_app_to_do_e9d613':
    '¿Qué más te gustaría que hiciera tu aplicación?',
  'planner.copy.your_demo_app_is_ready_with_fictional_records_open_its__aab3ea':
    'Tu aplicación de demostración está lista con registros ficticios. Abre su menú principal para explorar o editar un registro. Editar organiza el menú y la disposición de las páginas. ¿Qué más te gustaría que hiciera tu aplicación?',
  'planner.copy.your_changes_are_applied_in_the_planner_776eab':
    'Tus cambios se han aplicado en el planificador.',
  'planner.copy.section_in_the_planner_s_main_menu_3ab7fb':
    '{section} en el menú principal del planificador',
  'planner.copy.the_planner_s_main_menu_a81912':
    'el menú principal del planificador',
  'planner.copy.added_count_menu_item_find_it_under_location_9a9987':
    'Se ha añadido {count} entrada al menú. La encontrarás en {location}.',
  'planner.copy.added_count_menu_items_find_them_under_location_d5c000':
    'Se han añadido {count} entradas al menú. Las encontrarás en {location}.',
  'planner.copy.value1_is_not_an_object_5c54a3': '{value1} no es un objeto',
  'planner.copy.value1_has_no_objectref_3782ea': '{value1} no tiene objectRef',
  'planner.copy.value1_has_no_fieldname_36ce54': '{value1} no tiene fieldName',
  'planner.copy.value1_must_have_scopetype_app_46a23c':
    '{value1} debe tener scopeType "app"',
  'planner.copy.value1_value2_is_invalid_ba1a79':
    '{value1}.{value2} no es válido',
  'planner.copy.value1_visibility_is_invalid_e569af':
    '{value1}.visibility no es válido',
  'planner.copy.value1_displayorder_is_invalid_e3b930':
    '{value1}.displayOrder no es válido',
  'planner.copy.value1_locked_is_invalid_930e61':
    '{value1}.locked no es válido',
  'planner.copy.layout_must_be_an_object_with_version_1_515c72':
    'layout debe ser un objeto con versión 1',
  'planner.copy.layout_value1_must_be_a_list_of_strings_30632c':
    'layout.{value1} debe ser una lista de cadenas de texto',
  'planner.copy.layout_value1_must_be_an_object_c59f7b':
    'layout.{value1} debe ser un objeto',
  'planner.copy.layout_itemorder_value1_must_be_a_list_of_strings_8b1ab6':
    'layout.itemOrder.{value1} debe ser una lista de cadenas de texto',
  'planner.copy.layout_moved_value1_must_be_a_string_00ffa9':
    'layout.moved.{value1} debe ser una cadena de texto',
  'planner.copy.this_cookbook_is_version_value1_newer_than_this_planner_7ed688':
    'La versión {value1} de este recetario es más reciente de lo que admite este planificador ({value2}). Actualiza el planificador o vuelve a exportarlo.',
  'planner.copy.cookbook_version_value1_is_not_supported_this_planner_r_40dfbc':
    'La versión {value1} del recetario no es compatible (este planificador lee la versión {value2}).',
  'planner.copy.the_cookbook_lists_the_feature_value1_more_than_once_7187ac':
    'El recetario enumera la función {value1} más de una vez.',
  'planner.copy.invalid_cookbook_value1_046efc':
    'Recetario no válido: {value1}.',
  'planner.copy.invalid_cookbook_exposure_for_value1_must_list_api_mcp__439922':
    'Recetario no válido: la exposición de {value1} debe enumerar api, mcp o cli.',
  'planner.copy.the_cookbook_value1_must_be_a_string_f5e59f':
    'El campo "{value1}" del recetario debe ser una cadena de texto.',
  'planner.copy.the_theme_preset_must_be_one_of_value1_35f184':
    'El tema debe ser uno de {value1}.',
  'planner.copy.the_theme_value1_must_be_one_of_value2_4f00bb':
    'El campo {value1} del tema debe ser uno de {value2}.',
  'planner.copy.the_theme_font_must_be_one_of_value1_42ba5e':
    'La fuente del tema debe ser una de {value1}.',
  'planner.copy.preview_plan_id_changed_f5a473':
    'Ha cambiado el identificador del plan de la vista previa.',
  'planner.copy.preview_tool_name_is_unavailable_5f637c':
    'La herramienta {name} de la vista previa no está disponible.',
  'planner.copy.kitchen_preview_answered_status_7c343d':
    'La vista previa de Kitchen respondió con el estado {status}.',
  'planner.copy.overview_id_is_not_a_page_in_this_app_and_was_dropped_70b750':
    'La vista general {id} no es una página de esta aplicación y se ha descartado.',
  'planner.copy.overview_id_entry_was_dropped_reason_ca8706':
    'Vista general {id}: se ha descartado {entry} ({reason}).',
  'planner.copy.widget_id_type_112f42': 'el widget {id}{type}',
  'planner.copy.an_entry_9fb7f2': 'una entrada',
  'planner.copy.sorry_say_that_again_43df06': 'Perdona, ¿puedes repetirlo?',
  'planner.copy.group_what_9a8a11': '¿Qué quieres agrupar?',
  'planner.copy.unknown_record_reference_reference_c01374':
    'Referencia de registro desconocida: {reference}',
  'planner.copy.a_delete_needs_an_id_or_a_match_6913b4':
    'Para eliminar se necesita un identificador o un criterio de coincidencia',
  'planner.copy.no_model_with_id_id_4eaf85':
    'No hay ningún registro de {model} con el identificador {id}',
  'planner.copy.this_model_has_been_issued_so_its_lines_can_no_longer_c_b0b096':
    'Este registro de {model} ya se ha emitido, por lo que sus líneas no se pueden modificar.',
  'planner.copy.the_catalog_has_no_model_model_9d4a19':
    'El catálogo no contiene el modelo {model}',
  'planner.copy.a_form_field_maps_to_alias_field_got_target_a5a6da':
    'Un campo del formulario debe apuntar a "alias.field"; se recibió "{target}"',
  'planner.copy.form_field_field_maps_to_unknown_alias_e97614':
    'El campo de formulario {field} apunta al alias desconocido {alias}',
  'planner.copy.model_has_no_field_field_form_field_input_beb29a':
    '{model} no tiene el campo {field} (campo de formulario {input})',
  'planner.copy.the_measures_c482ee': 'las medidas',
  'planner.copy.the_filters_a100ea': 'los filtros',
  'planner.copy.a_measure_c74540': 'una medida',
  'planner.copy.a_filter_9101c0': 'un filtro',
  'planner.copy.the_field_filter_7ce4e7': 'el filtro {field}',
  'planner.copy.more_than_count_measures_b129cf': 'más de {count} medidas',
  'planner.copy.more_than_count_filters_aa29ed': 'más de {count} filtros',
  'planner.copy.the_period_a32361': 'el período',
  'planner.copy.the_grouping_e18601': 'la agrupación',
  'planner.copy.the_time_grouping_c3d3a2': 'la agrupación temporal',
  'planner.copy.the_date_b571e9': 'la fecha',
  'planner.copy.group_source_by_what_31aadc':
    '¿Por qué quieres agrupar {source}?',
  'planner.copy.your_model_records_all_in_one_place_815584':
    'Todos tus registros de {model} en un solo lugar.',
  'planner.copy.connect_your_model_on_the_ai_page_first_then_i_can_help_0201cc':
    'Conecta primero tu modelo en la página de IA y podré ayudarte.',
  'planner.copy.no_model_is_connected_yet_so_i_cannot_help_the_planner__c63217':
    'Aún no hay ningún modelo conectado, por lo que no puedo ayudarte. El planificador funciona sin uno.',
  'planner.copy.the_server_answered_status_3b5975':
    'el servidor respondió con el estado {status}',
  'planner.copy.product_image_1d9518': 'Imagen del producto',
  'planner.copy.wait_for_the_assistant_to_finish_or_stop_it_then_try_ag_abb4dc':
    'Espera a que termine el asistente, o detenlo, y vuelve a intentarlo.',
  'planner.copy.field_is_value_c3fd02': '{field} es {value}',
  'planner.copy.field_is_not_value_f34865': '{field} no es {value}',
  'planner.copy.field_over_value_c6d57f': '{field} supera {value}',
  'planner.copy.field_at_least_value_bbed9f': '{field} es al menos {value}',
  'planner.copy.field_under_value_6380d7': '{field} es inferior a {value}',
  'planner.copy.field_at_most_value_ca6bee': '{field} es como máximo {value}',
  'planner.copy.field_contains_value_009d65': '{field} contiene {value}',
  'cookbook.receipts.named': 'La aplicación se llama {name}.',
  'cookbook.receipts.specs':
    'Se han actualizado las especificaciones de la aplicación.',
  'cookbook.receipts.details':
    'Se han actualizado los detalles de la aplicación.',
  'cookbook.receipts.rename_section': 'La sección ahora se llama {label}.',
  'cookbook.receipts.rename_item': 'La entrada ahora se llama {label}.',
  'cookbook.receipts.entry_restored':
    'Se ha restaurado el nombre de la entrada.',
  'cookbook.receipts.hide': 'Oculto.',
  'cookbook.receipts.show': 'Visible.',
  'cookbook.receipts.reset_theme': 'Tema: predeterminado.',
  'cookbook.receipts.undo': 'Deshecho.',
  'cookbook.receipts.apply_cookbook': '{name} está configurado.',
  'cookbook.receipts.add_cookbook': 'Se ha añadido el recetario {name}.',
  'cookbook.receipts.import_cookbook': 'Se han importado {count} recetas.',
  'cookbook.receipts.import_recipe': 'Se ha importado {count} receta.',
  'cookbook.receipts.set_policy': 'Se ha actualizado {model} {field}.',
  'cookbook.receipts.added': 'Se ha añadido {names}.',
  'cookbook.receipts.removed': 'Se ha eliminado {names}.',
  'cookbook.receipts.kept': 'Se conserva {names} (necesario).',
  'cookbook.receipts.settings.currency': 'Moneda: {value}.',
  'cookbook.receipts.settings.taxRate': 'Impuestos: {value}.',
  'cookbook.receipts.settings.paymentTerms': 'Condiciones: {value}.',
  'cookbook.receipts.settings.pricesIncludeTax.included':
    'Los precios incluyen impuestos.',
  'cookbook.receipts.settings.pricesIncludeTax.excluded':
    'Los precios no incluyen impuestos.',
  'cookbook.receipts.theme.brand': 'Tema: color de marca {color}.',
  'cookbook.receipts.theme.preset': 'Tema: {name}.',
  'cookbook.receipts.theme.palette': 'Paleta: {name}.',
  'cookbook.receipts.theme.palette_default': 'Paleta: predeterminada.',
  'cookbook.receipts.theme.scheme.light': 'Claro.',
  'cookbook.receipts.theme.scheme.dark': 'Oscuro.',
  'cookbook.receipts.settings.taxRounding.line':
    'Redondeo de impuestos por línea.',
  'cookbook.receipts.settings.taxRounding.document':
    'Redondeo de impuestos por documento.',
};
