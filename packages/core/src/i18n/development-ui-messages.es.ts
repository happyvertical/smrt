import type { interfaceEnglishMessages } from './development-ui-messages.js';

export const developmentUiSpanishMessages = {
  'core.vite.default_ui.title': 'Interfaz de desarrollo de SMRT',
  'core.vite.default_ui.shell_loading': 'Cargando la interfaz de SMRT...',
  'core.vite.default_ui.template_failure':
    'No se encontró el archivo de plantilla. No se pudo cargar el código de la interfaz.',
  'core.vite.default_ui.dashboard_subtitle':
    'Panel generado automáticamente para tus objetos de SMRT',
  'core.vite.default_ui.objects': 'Objetos',
  'core.vite.default_ui.fields': 'Campos',
  'core.vite.default_ui.methods': 'Métodos',
  'core.vite.default_ui.empty_title': 'No se encontraron objetos de SMRT',
  'core.vite.default_ui.empty_instruction':
    'Crea una clase que extienda SmrtObject y decórala con @smrt()',
  'core.vite.default_ui.collection_loading': 'Cargando...',
  'core.vite.default_ui.required': '(obligatorio)',
  'core.vite.default_ui.custom_actions': 'Acciones personalizadas',
  'core.vite.default_ui.list_all': 'Listar todo',
  'core.vite.default_ui.create_new': 'Crear nuevo',
  'core.vite.default_ui.api_endpoint': 'Endpoint de la API',
  'core.vite.default_ui.item_count': '{count} elementos',
  'core.vite.default_ui.item_count_one': '{count} elemento',
  'core.vite.default_ui.error': 'Error',
  'core.vite.default_ui.dashboard_error': 'Error al cargar la interfaz de SMRT',
  'core.vite.default_ui.error_message': 'Error: {message}',
  'core.vite.default_ui.list_title': '{collection} - Lista',
  'core.vite.default_ui.create_title': 'Crear {model}',
  'core.vite.default_ui.create_submit': 'Crear',
  'core.vite.default_ui.created': '¡Se creó correctamente!',
  'core.vite.default_ui.create_failed': 'No se pudo crear',
  'core.vite.default_ui.action_confirm':
    'Se ejecutará la acción «{action}» en el primer elemento de {collection}. ¿Continuar?',
  'core.vite.default_ui.action_empty':
    'No se encontraron elementos en la colección',
  'core.vite.default_ui.action_placeholder':
    'La acción personalizada «{action}» se ejecutaría aquí. Consulta la consola para ver los detalles.',
} as const satisfies Record<keyof typeof interfaceEnglishMessages, string>;
