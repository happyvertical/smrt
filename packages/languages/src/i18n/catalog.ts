import { languageFillSpanish } from '../fill-catalog.js';
import { messageCatalog as english } from './catalog.generated.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';

const captions = [
  ['en', packageEnglishMessages],
  ['es', packageSpanishMessages],
] as const;
export const messageCatalog = {
  packageName: english.packageName,
  messages: [
    ...english.messages,
    ...captions.flatMap(([locale, messages]) =>
      Object.entries(messages).map(([key, template]) => ({
        key,
        locale,
        template,
      })),
    ),
    ...Object.entries(languageFillSpanish).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    { key: 'languages.settings.title', locale: 'es', template: 'Idiomas' },
    {
      key: 'languages.settings.default',
      locale: 'es',
      template: 'Idioma predeterminado',
    },
    {
      key: 'languages.settings.enabled',
      locale: 'es',
      template: 'Idiomas habilitados (separados por comas)',
    },
    {
      key: 'languages.settings.preserved',
      locale: 'es',
      template: 'Deshabilitar un idioma conserva sus traducciones.',
    },
    {
      key: 'languages.settings.save_preferences',
      locale: 'es',
      template: 'Guardar configuración de idiomas',
    },
    {
      key: 'languages.settings.locale',
      locale: 'es',
      template: 'Idioma de traducción',
    },
    {
      key: 'languages.settings.search',
      locale: 'es',
      template: 'Buscar textos',
    },
    { key: 'languages.settings.package', locale: 'es', template: 'Paquete' },
    {
      key: 'languages.settings.all_packages',
      locale: 'es',
      template: 'Todos los paquetes',
    },
    {
      key: 'languages.settings.coverage',
      locale: 'es',
      template:
        '{exact} de {total} traducciones exactas; {missing} faltantes; {pendingReview} pendientes de revisión.',
    },
    { key: 'languages.settings.missing', locale: 'es', template: 'Faltante' },
    {
      key: 'languages.settings.fallback',
      locale: 'es',
      template: 'Idioma alternativo / falta traducción exacta',
    },
    {
      key: 'languages.settings.shipped',
      locale: 'es',
      template: 'Texto incluido',
    },
    {
      key: 'languages.settings.no_shipped',
      locale: 'es',
      template: 'No hay traducción exacta incluida',
    },
    {
      key: 'languages.settings.effective',
      locale: 'es',
      template: 'Texto efectivo',
    },
    {
      key: 'languages.settings.after_reset',
      locale: 'es',
      template: 'Después de restablecer',
    },
    {
      key: 'languages.settings.override',
      locale: 'es',
      template: 'Personalizar {key}',
    },
    {
      key: 'languages.settings.preview',
      locale: 'es',
      template: 'Vista previa',
    },
    {
      key: 'languages.settings.save',
      locale: 'es',
      template: 'Guardar personalización',
    },
    {
      key: 'languages.settings.reset',
      locale: 'es',
      template: 'Restablecer personalización',
    },
    {
      key: 'languages.settings.approve',
      locale: 'es',
      template: 'Aprobar traducción',
    },
    {
      key: 'languages.settings.empty',
      locale: 'es',
      template: 'No hay textos coincidentes.',
    },
    {
      key: 'languages.settings.error',
      locale: 'es',
      template: 'La solicitud de idioma falló. Inténtalo de nuevo.',
    },
    {
      key: 'languages.settings.source_code',
      locale: 'es',
      template: 'Catálogo incluido',
    },
    {
      key: 'languages.settings.source_config',
      locale: 'es',
      template: 'Configuración',
    },
    {
      key: 'languages.settings.source_app',
      locale: 'es',
      template: 'Personalización de aplicación',
    },
    {
      key: 'languages.settings.source_tenant',
      locale: 'es',
      template: 'Personalización de organización',
    },
    { key: 'languages.recipe.language', locale: 'es', template: 'Idioma' },
    {
      key: 'languages.recipe.summary',
      locale: 'es',
      template:
        'Permita que cada persona elija su idioma, con uno predeterminado para la organización.',
    },
    {
      key: 'languages.settings.source_missing',
      locale: 'es',
      template: 'Faltante',
    },
  ],
};
