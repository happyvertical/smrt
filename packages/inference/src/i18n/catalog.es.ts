import type { ApplicationMessage } from '@happyvertical/smrt-ui/i18n/catalog';
/** Authored Spanish interface messages; host and user text is never translated. */
export const spanishMessages: readonly ApplicationMessage[] = [
  {
    key: 'inference.prompt_history.blocked',
    locale: 'es',
    template: 'Bloqueadas',
  },
  { key: 'inference.prompt_history.calls', locale: 'es', template: 'Llamadas' },
  {
    key: 'inference.prompt_history.compare',
    locale: 'es',
    template: 'Comparar',
  },
  {
    key: 'inference.prompt_history.comparison_summary',
    locale: 'es',
    template:
      'Base de coste: {costBasis}. Filas: {rows}; sin correspondencia: {unmatched}; en ambos lados: {inBoth}; filas de agentes externos excluidas: {externalAgent}.',
  },
  {
    key: 'inference.prompt_history.comparison_title',
    locale: 'es',
    template: 'Comparación: {promptKey}',
  },
  {
    key: 'inference.prompt_history.empty_history',
    locale: 'es',
    template:
      'No hay plantillas registradas para esta instrucción y este periodo.',
  },
  {
    key: 'inference.prompt_history.empty_transcripts',
    locale: 'es',
    template: 'No hay transcripciones almacenadas para este lado.',
  },
  {
    key: 'inference.prompt_history.first_seen',
    locale: 'es',
    template: 'Primera aparición',
  },
  {
    key: 'inference.prompt_history.hash',
    locale: 'es',
    template: 'Hash de plantilla',
  },
  {
    key: 'inference.prompt_history.heading',
    locale: 'es',
    template: 'Historial y comparación de instrucciones',
  },
  {
    key: 'inference.prompt_history.history_title',
    locale: 'es',
    template: 'Historial de plantillas: {promptKey}',
  },
  {
    key: 'inference.prompt_history.intro',
    locale: 'es',
    template:
      'Explora el uso registrado. Estas vistas nunca ejecutan instrucciones.',
  },
  {
    key: 'inference.prompt_history.last_seen',
    locale: 'es',
    template: 'Última aparición',
  },
  { key: 'inference.prompt_history.layers', locale: 'es', template: 'Capas' },
  {
    key: 'inference.prompt_history.load_error',
    locale: 'es',
    template:
      'No se pudo cargar el historial de instrucciones registradas. Inténtalo de nuevo.',
  },
  {
    key: 'inference.prompt_history.load_history',
    locale: 'es',
    template: 'Cargar historial de plantillas',
  },
  {
    key: 'inference.prompt_history.loading',
    locale: 'es',
    template: 'Cargando el uso registrado…',
  },
  { key: 'inference.prompt_history.metric', locale: 'es', template: 'Métrica' },
  {
    key: 'inference.prompt_history.metric_blocked',
    locale: 'es',
    template: 'Bloqueadas',
  },
  {
    key: 'inference.prompt_history.metric_calls',
    locale: 'es',
    template: 'Llamadas',
  },
  {
    key: 'inference.prompt_history.metric_completionTokens',
    locale: 'es',
    template: 'Tokens de respuesta',
  },
  {
    key: 'inference.prompt_history.metric_degradedRate',
    locale: 'es',
    template: 'Tasa de degradación',
  },
  {
    key: 'inference.prompt_history.metric_estimatedCost',
    locale: 'es',
    template: 'Coste estimado (USD)',
  },
  {
    key: 'inference.prompt_history.metric_fallbackRate',
    locale: 'es',
    template: 'Tasa de uso de alternativas',
  },
  {
    key: 'inference.prompt_history.metric_meanCost',
    locale: 'es',
    template: 'Coste medio (llamadas con coste calculado)',
  },
  {
    key: 'inference.prompt_history.metric_meanScore',
    locale: 'es',
    template: 'Puntuación media',
  },
  {
    key: 'inference.prompt_history.metric_p50',
    locale: 'es',
    template: 'Latencia p50 (ms)',
  },
  {
    key: 'inference.prompt_history.metric_p90',
    locale: 'es',
    template: 'Latencia p90 (ms)',
  },
  {
    key: 'inference.prompt_history.metric_p95',
    locale: 'es',
    template: 'Latencia p95 (ms)',
  },
  {
    key: 'inference.prompt_history.metric_p99',
    locale: 'es',
    template: 'Latencia p99 (ms)',
  },
  {
    key: 'inference.prompt_history.metric_promptTokens',
    locale: 'es',
    template: 'Tokens de entrada',
  },
  {
    key: 'inference.prompt_history.metric_totalTokens',
    locale: 'es',
    template: 'Tokens totales',
  },
  {
    key: 'inference.prompt_history.metric_transcriptCount',
    locale: 'es',
    template: 'Transcripciones almacenadas',
  },
  {
    key: 'inference.prompt_history.metric_uncostedCalls',
    locale: 'es',
    template: 'Llamadas sin coste calculado',
  },
  {
    key: 'inference.prompt_history.model',
    locale: 'es',
    template: 'Modelo (provider:model)',
  },
  { key: 'inference.prompt_history.models', locale: 'es', template: 'Modelos' },
  {
    key: 'inference.prompt_history.outcomes',
    locale: 'es',
    template: 'Distribución de resultados',
  },
  {
    key: 'inference.prompt_history.prompt_key',
    locale: 'es',
    template: 'Clave de la instrucción',
  },
  {
    key: 'inference.prompt_history.run_compare',
    locale: 'es',
    template: 'Comparar ejecuciones registradas',
  },
  {
    key: 'inference.prompt_history.selector_a',
    locale: 'es',
    template: 'A: {selector}',
  },
  {
    key: 'inference.prompt_history.selector_b',
    locale: 'es',
    template: 'B: {selector}',
  },
  { key: 'inference.prompt_history.side_a', locale: 'es', template: 'Lado A' },
  {
    key: 'inference.prompt_history.side_a_value',
    locale: 'es',
    template: 'Valor del lado A',
  },
  { key: 'inference.prompt_history.side_b', locale: 'es', template: 'Lado B' },
  {
    key: 'inference.prompt_history.side_b_value',
    locale: 'es',
    template: 'Valor del lado B',
  },
  { key: 'inference.prompt_history.since', locale: 'es', template: 'Desde' },
  { key: 'inference.prompt_history.tier', locale: 'es', template: 'Nivel' },
  {
    key: 'inference.prompt_history.transcript_summary',
    locale: 'es',
    template: '{labels}; puntuación {score}',
  },
  {
    key: 'inference.prompt_history.transcripts_title',
    locale: 'es',
    template: 'Transcripciones del lado {side} (primero las peor evaluadas)',
  },
  {
    key: 'inference.prompt_history.unattributed',
    locale: 'es',
    template: '(sin atribuir)',
  },
  {
    key: 'inference.prompt_history.unlabelled',
    locale: 'es',
    template: 'Sin etiqueta',
  },
  { key: 'inference.prompt_history.until', locale: 'es', template: 'Hasta' },
  {
    key: 'inference.prompt_history.use_a',
    locale: 'es',
    template: 'Usar como A',
  },
  {
    key: 'inference.prompt_history.use_b',
    locale: 'es',
    template: 'Usar como B',
  },
  {
    key: 'inference.prompt_history.recorded_cost_basis',
    locale: 'es',
    template:
      'Los costes estimados usan las tarifas de provider:model en USD por cada 1000 tokens registradas al realizar la llamada, incluidas las tarifas configuradas. Las llamadas sin tarifa coincidente se contabilizan sin coste calculado, no con coste cero.',
  },

  { key: 'inference.interface.test_failed', locale: 'es', template: 'Fallido' },
  {
    key: 'inference.presentation.cancel_unavailable',
    locale: 'es',
    template:
      'Este SDK de autenticación no puede cancelar un inicio de sesión pendiente',
  },
  {
    key: 'inference.presentation.sign_address',
    locale: 'es',
    template: 'La dirección de inicio de sesión no pertenecía a OpenAI.',
  },
  {
    key: 'inference.presentation.open_signin',
    locale: 'es',
    template: 'Solo se puede abrir la página de inicio de sesión de ChatGPT.',
  },
  {
    key: 'inference.interface.target_default_model',
    locale: 'es',
    template: '{provider}/modelo predeterminado',
  },
  {
    key: 'inference.presentation.binding_reason_0',
    locale: 'es',
    template: 'el destino de un nivel es un objeto',
  },
  {
    key: 'inference.presentation.binding_reason_1',
    locale: 'es',
    template:
      '"{keyMember}" parece una credencial; las claves solo se almacenan mediante smrt-secrets',
  },
  {
    key: 'inference.presentation.binding_reason_2',
    locale: 'es',
    template:
      'miembros no admitidos: {value1} (los puntos de conexión y los candidatos en línea pertenecen a un alias)',
  },
  {
    key: 'inference.presentation.binding_reason_3',
    locale: 'es',
    template:
      'el destino de un nivel es exactamente uno de { model, provider? }, { alias } o { kind: "fusion", fusion }',
  },
  {
    key: 'inference.presentation.binding_reason_4',
    locale: 'es',
    template: 'el tipo de fusión no coincide',
  },
  {
    key: 'inference.presentation.binding_reason_5',
    locale: 'es',
    template: 'nombre de fusión no válido',
  },
  {
    key: 'inference.presentation.binding_reason_6',
    locale: 'es',
    template: 'el tipo de alias no coincide',
  },
  {
    key: 'inference.presentation.binding_reason_7',
    locale: 'es',
    template: 'nombre de alias no válido',
  },
  {
    key: 'inference.presentation.binding_reason_8',
    locale: 'es',
    template: 'el tipo de modelo no coincide',
  },
  {
    key: 'inference.presentation.binding_reason_9',
    locale: 'es',
    template: 'un alias es { candidates: [...], description? }',
  },
  {
    key: 'inference.presentation.binding_reason_10',
    locale: 'es',
    template: 'un alias necesita candidatos',
  },
  {
    key: 'inference.presentation.binding_reason_11',
    locale: 'es',
    template: 'candidates[{index}] debe ser un objeto',
  },
  {
    key: 'inference.presentation.binding_reason_12',
    locale: 'es',
    template: 'candidates[{index}] tiene miembros no admitidos: {value1}',
  },
  {
    key: 'inference.presentation.binding_reason_13',
    locale: 'es',
    template: 'candidates[{index}].params debe ser un objeto',
  },
  {
    key: 'inference.presentation.binding_reason_14',
    locale: 'es',
    template: 'una fusión es un objeto JSON',
  },
  {
    key: 'inference.presentation.binding_reason_15',
    locale: 'es',
    template: 'el nivel predeterminado debe ser uno de {value1}',
  },
  {
    key: 'inference.presentation.binding_reason_16',
    locale: 'es',
    template: 'el ajuste de transcripciones debe ser un objeto',
  },
  {
    key: 'inference.presentation.binding_reason_17',
    locale: 'es',
    template:
      'el ajuste de transcripciones solo admite enabled, sample y maxBytes (se recibió {value1})',
  },
  {
    key: 'inference.presentation.binding_reason_18',
    locale: 'es',
    template: 'una lista de permitidos es un arreglo de referencias',
  },
  {
    key: 'inference.presentation.binding_reason_19',
    locale: 'es',
    template: 'entrada no válida en la lista de permitidos: {value1}',
  },
  {
    key: 'inference.presentation.binding_reason_20',
    locale: 'es',
    template: 'la URL base no es una URL',
  },
  {
    key: 'inference.presentation.binding_reason_21',
    locale: 'es',
    template: 'la URL base contiene credenciales',
  },
  {
    key: 'inference.presentation.binding_reason_22',
    locale: 'es',
    template:
      'una clave solo se envía mediante https (http sin cifrar está permitido para servidores de bucle local)',
  },
  {
    key: 'inference.presentation.binding_reason_23',
    locale: 'es',
    template: 'falta el proveedor',
  },
  {
    key: 'inference.presentation.binding_reason_24',
    locale: 'es',
    template: 'la clave está vacía',
  },
  {
    key: 'inference.presentation.binding_reason_25',
    locale: 'es',
    template:
      'no se conoce un punto de conexión para "{provider}"; introduzca primero su URL base',
  },
  {
    key: 'inference.presentation.binding_reason_26',
    locale: 'es',
    template: 'la clave de un preajuste necesita un modelo',
  },
  {
    key: 'inference.presentation.binding_reason_27',
    locale: 'es',
    template:
      'no se conoce un punto de conexión en {value1} para el preajuste "{preset}"',
  },
  {
    key: 'inference.presentation.binding_reason_28',
    locale: 'es',
    template:
      'no se conoce un punto de conexión en {value1} para "{value2}"; introduzca su URL base',
  },
  {
    key: 'inference.presentation.binding_reason_29',
    locale: 'es',
    template: 'ID de vinculación desconocido',
  },
  {
    key: 'inference.presentation.binding_reason_30',
    locale: 'es',
    template:
      'los alias y las fusiones solo se definen en el ámbito de la aplicación',
  },
  {
    key: 'inference.presentation.binding_reason_31',
    locale: 'es',
    template:
      'el ajuste de transcripciones solo pertenece al ámbito de la aplicación',
  },
  {
    key: 'inference.presentation.binding_reason_32',
    locale: 'es',
    template:
      'solo las vinculaciones tier y default-tier admiten una lista de permitidos del inquilino',
  },
  {
    key: 'inference.presentation.binding_reason_33',
    locale: 'es',
    template: 'nivel desconocido',
  },
  {
    key: 'inference.presentation.binding_reason_34',
    locale: 'es',
    template: 'un candidato de prueba nunca contiene una clave literal',
  },
  {
    key: 'inference.presentation.invalid_binding',
    locale: 'es',
    template: 'Vinculación de inferencia no válida "{binding}": {reason}',
  },
  {
    key: 'inference.presentation.key_refused',
    locale: 'es',
    template: 'No se puede vincular la clave: {reason}',
  },
  {
    key: 'inference.presentation.binding_refused',
    locale: 'es',
    template: 'Vinculación de inferencia rechazada: {issues}',
  },
  {
    key: 'inference.presentation.in_use',
    locale: 'es',
    template: '{binding} sigue siendo referenciado por {references}',
  },
  {
    key: 'inference.presentation.tenant_references',
    locale: 'es',
    template: 'vinculaciones de inquilinos: {count}',
  },
  {
    key: 'inference.presentation.not_allowed',
    locale: 'es',
    template: 'No tiene permiso para cambiar este ajuste.',
  },
  { key: 'inference.presentation.saved', locale: 'es', template: 'Guardado.' },
  {
    key: 'inference.presentation.changed_elsewhere',
    locale: 'es',
    template:
      'Estos ajustes cambiaron en otro lugar. Recargue la página e inténtelo de nuevo.',
  },
  {
    key: 'inference.presentation.choices_refused',
    locale: 'es',
    template: 'Estas opciones fueron rechazadas.',
  },
  {
    key: 'inference.presentation.change_refused',
    locale: 'es',
    template: 'El cambio fue rechazado.',
  },
  {
    key: 'inference.presentation.tenant_target',
    locale: 'es',
    template:
      'Los inquilinos no pueden vincular {binding} a {ref}: no está en la lista de permitidos del inquilino',
  },
  {
    key: 'inference.presentation.unreadable',
    locale: 'es',
    template:
      'no se puede leer la fila de aplicación fusion:{name} (no es un objeto JSON o contiene un miembro con forma de credencial); corríjala o elimínela',
  },
  {
    key: 'inference.presentation.no_model',
    locale: 'es',
    template: 'El motor conectado no tiene ningún modelo disponible.',
  },
  {
    key: 'inference.presentation.config_0',
    locale: 'es',
    template: '{path} debe ser un objeto',
  },
  {
    key: 'inference.presentation.config_1',
    locale: 'es',
    template: '{path}.alias debe ser una cadena no vacía',
  },
  {
    key: 'inference.presentation.config_2',
    locale: 'es',
    template: '{path} hace referencia al alias desconocido "{alias}"',
  },
  {
    key: 'inference.presentation.config_3',
    locale: 'es',
    template:
      '{path} especifica un alias y "{extra}"; un candidato de alias no admite nada más',
  },
  {
    key: 'inference.presentation.config_4',
    locale: 'es',
    template:
      '{path} especifica el preajuste desconocido "{value1}"; se esperaba uno de {value2}',
  },
  {
    key: 'inference.presentation.config_5',
    locale: 'es',
    template: '{path} especifica el preajuste "{value1}" sin un modelo',
  },
  {
    key: 'inference.presentation.config_6',
    locale: 'es',
    template: '{path} especifica un preajuste y un proveedor',
  },
  {
    key: 'inference.presentation.config_7',
    locale: 'es',
    template:
      '{path} necesita un alias, un preajuste o un proveedor y un modelo',
  },
  {
    key: 'inference.presentation.config_8',
    locale: 'es',
    template:
      '{path} aporta una clave propia sin baseUrl; una clave solo se envía a su propio punto de conexión (indique baseUrl del proveedor o elimine apiKeyEnv para usar su variable de clave)',
  },
  {
    key: 'inference.presentation.config_9',
    locale: 'es',
    template: '{path} no tiene candidatos',
  },
  {
    key: 'inference.presentation.config_10',
    locale: 'es',
    template: '{path} tiene el tipo "alias" sin un nombre de alias',
  },
  {
    key: 'inference.presentation.config_11',
    locale: 'es',
    template: '{path} apunta al alias desconocido "{name}"',
  },
  {
    key: 'inference.presentation.config_12',
    locale: 'es',
    template: '{path} tiene el tipo "fusion" sin una clave de fusión',
  },
  {
    key: 'inference.presentation.config_13',
    locale: 'es',
    template:
      '{path} apunta a la fusión desconocida "{name}" (defínala con defineFusion() o inference.fusions)',
  },
  {
    key: 'inference.presentation.config_14',
    locale: 'es',
    template: '{path} debe ser un objeto con mode y seats',
  },
  {
    key: 'inference.presentation.config_15',
    locale: 'es',
    template: '{path}.mode debe ser uno de {value1}; se recibió "{value2}"',
  },
  {
    key: 'inference.presentation.config_16',
    locale: 'es',
    template: '{path}.description debe ser una cadena',
  },
  {
    key: 'inference.presentation.config_17',
    locale: 'es',
    template: '{path}.seats debe ser un arreglo de puestos',
  },
  {
    key: 'inference.presentation.config_18',
    locale: 'es',
    template:
      'el número de puestos de {path}.seats debe ser exactamente {expected} para el modo "{value1}"; valor recibido: {value2}',
  },
  {
    key: 'inference.presentation.config_19',
    locale: 'es',
    template: '{at} debe ser un objeto con prompt y target',
  },
  {
    key: 'inference.presentation.config_20',
    locale: 'es',
    template: '{at}.prompt debe especificar una clave de prompt registrada',
  },
  {
    key: 'inference.presentation.config_21',
    locale: 'es',
    template: '{at}.name debe ser una cadena no vacía',
  },
  {
    key: 'inference.presentation.config_22',
    locale: 'es',
    template:
      '{at}.name "{value1}" está reservado para la fila de uso de la puerta de decisión',
  },
  {
    key: 'inference.presentation.config_23',
    locale: 'es',
    template:
      '{at} tiene el mismo nombre "{name}" que seats[{first}]; asigne un nombre a cada puesto (por defecto se usa la clave del prompt)',
  },
  {
    key: 'inference.presentation.config_24',
    locale: 'es',
    template: '{at}.temperature debe ser un número',
  },
  {
    key: 'inference.presentation.config_25',
    locale: 'es',
    template: '{at}.output debe ser "text" o "json"',
  },
  {
    key: 'inference.presentation.config_26',
    locale: 'es',
    template: '{at}.target "{target}" no es un nivel (auto, {value1})',
  },
  {
    key: 'inference.presentation.config_27',
    locale: 'es',
    template:
      '{at}.target especifica otra fusión; los puestos ejecutan un nivel, un alias o un modelo, nunca una fusión',
  },
  {
    key: 'inference.presentation.config_28',
    locale: 'es',
    template:
      '{at}.target debe ser el nombre de un nivel o un destino ({ alias }, { candidates } o { provider, model })',
  },
  {
    key: 'inference.presentation.config_29',
    locale: 'es',
    template: '{path}.gate solo se aplica a pair y handoff',
  },
  {
    key: 'inference.presentation.config_30',
    locale: 'es',
    template: '{path}.gate debe ser un objeto',
  },
  {
    key: 'inference.presentation.config_31',
    locale: 'es',
    template: '{path}.gate.criteria debe ser una cadena no vacía',
  },
  {
    key: 'inference.presentation.config_32',
    locale: 'es',
    template: '{path}.gate.sufficientWhen debe ser { choice, minConfidence }',
  },
  {
    key: 'inference.presentation.config_33',
    locale: 'es',
    template:
      '{path}.gate.sufficientWhen.choice debe ser una etiqueta no vacía distinta de "{value1}"',
  },
  {
    key: 'inference.presentation.config_34',
    locale: 'es',
    template:
      '{path}.gate.sufficientWhen.minConfidence debe ser un número en [0, 1]',
  },
  {
    key: 'inference.presentation.config_35',
    locale: 'es',
    template:
      '{at} especifica el prompt "{prompt}", que no se registró con definePrompt()',
  },
  {
    key: 'inference.presentation.config_36',
    locale: 'es',
    template: '{path} debe ser un objeto con candidates',
  },
  {
    key: 'inference.presentation.config_37',
    locale: 'es',
    template: 'inference.fusions debe ser un objeto de fusiones con nombre',
  },
  {
    key: 'inference.presentation.config_38',
    locale: 'es',
    template: 'inference.aliases tiene un ciclo: {value1}',
  },
  {
    key: 'inference.presentation.config_39',
    locale: 'es',
    template: 'inference.aliases tiene un ciclo a través de "{name}"',
  },
  {
    key: 'inference.presentation.config_40',
    locale: 'es',
    template: 'alias desconocido "{name}"',
  },
  {
    key: 'inference.presentation.api_key',
    locale: 'es',
    template: 'su clave de API',
  },
  {
    key: 'inference.presentation.chatgpt_out',
    locale: 'es',
    template: 'No se ha iniciado sesión en ChatGPT.',
  },
  {
    key: 'inference.presentation.missing',
    locale: 'es',
    template: '{label} no está instalado en este equipo.',
  },
  {
    key: 'inference.presentation.signed_out',
    locale: 'es',
    template: 'No se ha iniciado sesión en {label}.',
  },
  {
    key: 'inference.presentation.host_policy',
    locale: 'es',
    template:
      '{label} no puede iniciar el servidor de herramientas de la aplicación con esta versión de Codex. Actualice Codex y vuelva a comprobarlo en los ajustes de IA.',
  },
  {
    key: 'inference.presentation.directory',
    locale: 'es',
    template:
      '{label} necesita un directorio temporal con permiso de escritura.',
  },
  {
    key: 'inference.presentation.runtime',
    locale: 'es',
    template:
      '{label} no puede iniciarse en el entorno de procesos de esta aplicación. Compruebe su ejecutable y la instalación de Node.',
  },
  {
    key: 'inference.presentation.locked',
    locale: 'es',
    template:
      '{label} no admite la invocación restringida requerida. Actualice la CLI y vuelva a intentarlo.',
  },
  {
    key: 'inference.presentation.usage_limit',
    locale: 'es',
    template:
      'Su plan de ChatGPT ha alcanzado su límite de uso. Inténtelo más tarde o consulte Ajustes, Uso en ChatGPT.',
  },
  {
    key: 'inference.presentation.session',
    locale: 'es',
    template:
      'Su sesión de ChatGPT ya no es válida. Inicie sesión de nuevo para seguir usando el asistente.',
  },
  {
    key: 'inference.presentation.workspace',
    locale: 'es',
    template:
      'Esta cuenta o espacio de trabajo de ChatGPT no tiene permiso para usarse aquí. Inicie sesión con otra cuenta.',
  },
  {
    key: 'inference.presentation.unavailable',
    locale: 'es',
    template:
      'El uso del plan de ChatGPT no está disponible ahora. Su sesión sigue abierta. Inténtelo de nuevo en un momento.',
  },
  {
    key: 'inference.presentation.unsupported',
    locale: 'es',
    template:
      'El asistente envió algo que el uso del plan de ChatGPT no permite, por lo que no se realizó ninguna acción. Es un fallo de la aplicación, no de su cuenta.',
  },
  {
    key: 'inference.presentation.sign_in',
    locale: 'es',
    template: 'Iniciar sesión de nuevo',
  },
  {
    key: 'inference.presentation.declined',
    locale: 'es',
    template: 'Se rechazó el inicio de sesión en el navegador.',
  },
  {
    key: 'inference.presentation.permission',
    locale: 'es',
    template:
      'ChatGPT no permitió el uso del plan para esta cuenta. Compruebe la cuenta e inténtelo de nuevo.',
  },
  {
    key: 'inference.presentation.busy',
    locale: 'es',
    template:
      'Hay otro inicio de sesión en curso. Inténtelo de nuevo en un momento.',
  },
  {
    key: 'inference.presentation.timed_out',
    locale: 'es',
    template: 'El inicio de sesión no terminó a tiempo. Inténtelo de nuevo.',
  },
  {
    key: 'inference.presentation.failed',
    locale: 'es',
    template: 'El inicio de sesión no terminó. Inténtelo de nuevo.',
  },
  {
    key: 'inference.presentation.account',
    locale: 'es',
    template: 'Cuenta de ChatGPT',
  },
  {
    key: 'inference.presentation.sign_first',
    locale: 'es',
    template: 'Primero inicie sesión en ChatGPT.',
  },
  {
    key: 'inference.presentation.probe_preset',
    locale: 'es',
    template: 'sin probar: preajuste desconocido "{preset}"',
  },
  {
    key: 'inference.presentation.probe_key',
    locale: 'es',
    template:
      'sin probar: la clave de un candidato necesita su propia baseUrl (nunca se envía al punto de conexión predeterminado de un proveedor)',
  },
  {
    key: 'inference.presentation.probe_none',
    locale: 'es',
    template: 'no hay una prueba económica para el proveedor "{provider}"',
  },
  {
    key: 'inference.presentation.probe_redirect',
    locale: 'es',
    template:
      '{where} redirigió la solicitud (no se siguió la redirección: la clave permanece en su propio punto de conexión)',
  },
  {
    key: 'inference.presentation.probe_ok',
    locale: 'es',
    template: '{where} respondió {status}',
  },
  {
    key: 'inference.presentation.probe_credential',
    locale: 'es',
    template: '{where} respondió {status} (credencial rechazada)',
  },
  {
    key: 'inference.presentation.probe_quota',
    locale: 'es',
    template: '{where} respondió {status} (límite de cuota o frecuencia)',
  },
  {
    key: 'inference.presentation.probe_error',
    locale: 'es',
    template: '{where} respondió {status} (error del punto de conexión)',
  },
  {
    key: 'inference.presentation.probe_timeout',
    locale: 'es',
    template: '{where} no respondió en {timeoutMs} ms',
  },
  {
    key: 'inference.presentation.probe_unreachable',
    locale: 'es',
    template: '{where} no es accesible ({error})',
  },
  {
    key: 'inference.presentation.probe_origin',
    locale: 'es',
    template:
      'la clave guardada está vinculada a {origin} y nunca se envía a {where}; guarde una clave para este punto de conexión',
  },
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
    key: 'inference.interface.local_autonomy',
    locale: 'es',
    template: 'Qué puede cambiar la IA de este equipo sin preguntar',
  },
  {
    key: 'inference.interface.local_autonomy_ask',
    locale: 'es',
    template: 'Nada: preguntar antes de cada cambio',
  },
  {
    key: 'inference.interface.local_autonomy_full',
    locale: 'es',
    template: 'Lo mismo que una IA en línea',
  },
  {
    key: 'inference.interface.local_autonomy_graded',
    locale: 'es',
    template: 'Lo que corresponda a la nota del modelo',
  },
  {
    key: 'inference.interface.local_autonomy_hint',
    locale: 'es',
    template:
      'Esto nunca limita lo que puede hacer, solo lo que espera su aprobación.',
  },
  {
    key: 'inference.interface.local_autonomy_records',
    locale: 'es',
    template: 'Añadir y editar registros; preguntar antes de algo mayor',
  },
  {
    key: 'inference.interface.local_grade_basic',
    locale: 'es',
    template:
      'La nota de este modelo es Básica: pregunta antes de cada cambio.',
  },
  {
    key: 'inference.interface.local_grade_good',
    locale: 'es',
    template:
      'La nota de este modelo es Buena: añade y edita registros por sí mismo y pregunta antes de algo mayor.',
  },
  {
    key: 'inference.interface.local_grade_strong',
    locale: 'es',
    template: 'La nota de este modelo es Fuerte: trabaja como una IA en línea.',
  },
  {
    key: 'inference.interface.local_grade_ungraded',
    locale: 'es',
    template: 'Este modelo aún no tiene nota: pregunta antes de cada cambio.',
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
    key: 'inference.interface.default_tier_label',
    locale: 'es',
    template: 'Nivel predeterminado',
  },
  {
    key: 'inference.interface.more_options',
    locale: 'es',
    template: 'Más opciones',
  },
  {
    key: 'inference.interface.api_key_label',
    locale: 'es',
    template: 'Clave de API',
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
  {
    key: 'inference.recipe.provider',
    locale: 'es',
    template: 'Proveedor de IA',
  },
  {
    key: 'inference.recipe.summary',
    locale: 'es',
    template: 'Elija el proveedor de IA de texto, el modelo y la clave de API.',
  },
];
