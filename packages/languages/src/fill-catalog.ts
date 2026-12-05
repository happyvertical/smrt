/** Server-safe data: import explicitly when assembling the application catalog. */
export const languageFillEnglish = {
  'languages.fill.title': 'Fill missing translations',
  'languages.fill.preview': 'Preview eligible strings',
  'languages.fill.enqueue': 'Translate selected gaps',
  'languages.fill.refresh': 'Refresh progress',
  'languages.fill.retry': 'Retry missing strings',
  'languages.fill.review': 'Review generated translations',
  'languages.fill.eligible': 'Eligible strings: {count}',
  'languages.fill.failure': 'Translation request failed. Try again.',
  'languages.fill.empty': 'No exact-locale gaps in this selection.',
  'languages.fill.disabled': 'AI translation is disabled.',
  'languages.fill.skipped':
    'Translation was skipped. Check supported languages and AI settings.',
  'languages.fill.pending': 'Queued',
  'languages.fill.running': 'Translating',
  'languages.fill.completed': 'Complete',
  'languages.fill.failed': 'Failed',
  'languages.fill.cancelled': 'Cancelled',
  'languages.fill.scope': '{scope} · {locale}',
  'languages.fill.entry': '{key}: {status}',
  'languages.fill.entryError': '{key}: {status} — {error}',
  'languages.fill.enqueueError': '{key}: {error}',
};
export const languageFillSpanish: Record<
  keyof typeof languageFillEnglish,
  string
> = {
  'languages.fill.title': 'Completar traducciones faltantes',
  'languages.fill.preview': 'Ver cadenas disponibles',
  'languages.fill.enqueue': 'Traducir cadenas seleccionadas',
  'languages.fill.refresh': 'Actualizar progreso',
  'languages.fill.retry': 'Reintentar cadenas faltantes',
  'languages.fill.review': 'Revisar traducciones generadas',
  'languages.fill.eligible': 'Cadenas disponibles: {count}',
  'languages.fill.failure':
    'No se pudo solicitar la traducción. Inténtalo de nuevo.',
  'languages.fill.empty': 'No faltan traducciones exactas en esta selección.',
  'languages.fill.disabled': 'La traducción con IA está desactivada.',
  'languages.fill.skipped':
    'Se omitió la traducción. Revisa los idiomas compatibles y la configuración de IA.',
  'languages.fill.pending': 'En cola',
  'languages.fill.running': 'Traduciendo',
  'languages.fill.completed': 'Completado',
  'languages.fill.failed': 'Error',
  'languages.fill.cancelled': 'Cancelado',
  'languages.fill.scope': '{scope} · {locale}',
  'languages.fill.entry': '{key}: {status}',
  'languages.fill.entryError': '{key}: {status} — {error}',
  'languages.fill.enqueueError': '{key}: {error}',
};
export const languageFillCatalog = {
  packageName: '@happyvertical/smrt-languages',
  messages: [
    ...Object.entries(languageFillEnglish).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(languageFillSpanish).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
