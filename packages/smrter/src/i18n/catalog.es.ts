import type { ApplicationMessage } from '@happyvertical/smrt-ui/i18n/catalog';

/** Authored Spanish interface messages; host and user text is never translated. */
export const spanishMessages: readonly ApplicationMessage[] = [
  {
    key: 'smrter.interface.daily_log_heading',
    locale: 'es',
    template: 'Registro diario ({windowKey})',
  },
  {
    key: 'smrter.interface.evidence_section',
    locale: 'es',
    template: 'Evidencia autorizada',
  },
  {
    key: 'smrter.interface.metrics_summary',
    locale: 'es',
    template:
      '{runs} ejecuciones · {calls} llamadas · {tokens} tokens · {outcomes} resultados',
  },
  {
    key: 'smrter.interface.no_permitted_evidence',
    locale: 'es',
    template: 'No hay referencias de evidencia autorizadas en esta ventana.',
  },
  {
    key: 'smrter.interface.open_in_attention',
    locale: 'es',
    template: 'Abrir en Atención',
  },
  {
    key: 'smrter.interface.open_questions',
    locale: 'es',
    template: '{count} preguntas abiertas',
  },
  {
    key: 'smrter.interface.open_triage_items',
    locale: 'es',
    template: '{count} elementos de triaje abiertos',
  },
  {
    key: 'smrter.interface.questions_section',
    locale: 'es',
    template: 'Preguntas pendientes',
  },
  {
    key: 'smrter.interface.retrieval_gaps_heading',
    locale: 'es',
    template: 'Brechas de recuperación registradas',
  },
  {
    key: 'smrter.interface.stale_reference',
    locale: 'es',
    template: 'Revisión desactualizada',
  },
  {
    key: 'smrter.interface.status_attention',
    locale: 'es',
    template: 'Requiere atención',
  },
  {
    key: 'smrter.interface.status_degraded',
    locale: 'es',
    template: 'Degradado',
  },
  {
    key: 'smrter.interface.status_green',
    locale: 'es',
    template: 'Saludable',
  },
  {
    key: 'smrter.interface.triage_occurrences',
    locale: 'es',
    template: '{count} ocurrencias',
  },
  {
    key: 'smrter.interface.triage_rung_badge',
    locale: 'es',
    template: 'Peldaño {rung} · {category}',
  },
  {
    key: 'smrter.interface.triage_section',
    locale: 'es',
    template: 'Hallazgos de triaje',
  },
  {
    key: 'smrter.interface.waiting_approvals',
    locale: 'es',
    template: '{count} aprobaciones pendientes',
  },
];
