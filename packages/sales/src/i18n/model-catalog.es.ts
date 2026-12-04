/** Spanish captions and sourced help for exposed stock Cookbook models. */
export const modelSpanishMessages = {
  'sales.models.Agreement.label': 'Acuerdo',
  'sales.models.AttributionException.label': 'Excepción de atribución',
  'sales.models.AttributionPolicy.label': 'Política de atribución',
  'sales.models.Commission.label': 'Comisión',
  'sales.models.CommissionAdjustment.label': 'Ajuste de comisión',
  'sales.models.CommissionPayout.label': 'Desembolso de comisión',
  'sales.models.CommissionPlan.label': 'Plan de comisiones',
  'sales.models.Earner.label': 'Beneficiario de ingresos',
  'sales.models.EarnerSourceAttribution.label':
    'Atribución de origen de beneficiario',
  'sales.models.EarningEvent.label': 'Evento de ingresos',
  'sales.models.ExecutedAgreement.label': 'Acuerdo formalizado',
  'sales.models.Lead.label': 'Cliente potencial',
  'sales.models.Lead.description':
    'Lead es un cliente potencial identificado: una persona u organización que ha mostrado interés pero aún no se ha cualificado como Opportunity.',
  'sales.models.Opportunity.label': 'Oportunidad',
  'sales.models.Opportunity.description':
    'Opportunity es una interacción cualificada: una operación con valor esperado que avanza por las etapas de una PipelineDefinition.',
  'sales.models.OpportunityConversion.label': 'Conversión de oportunidad',
  'sales.models.OpportunityConversion.description':
    'OpportunityConversion registra que una oportunidad WON se materializó en un registro posterior: un cliente, proyecto, contrato, suscripción o cualquier tipo definido por quien realiza la llamada.',
  'sales.models.PipelineDefinition.label': 'Definición de proceso comercial',
  'sales.models.PipelineDefinition.description':
    'PipelineDefinition da nombre a un conjunto ordenado de etapas por las que avanzan las oportunidades. Cada organización puede configurar varios procesos (por ejemplo, default, enterprise y renewals) y reorganizar las etapas conservando los modelos Lead y Opportunity.',
  'sales.models.PipelineStage.label': 'Etapa de proceso comercial',
  'sales.models.PipelineStage.description':
    'PipelineStage es un paso configurable de un proceso comercial.',
  'sales.models.Referral.label': 'Recomendación',
  'sales.models.ReferralAgreement.label': 'Acuerdo de recomendación',
  'sales.models.ReferralLink.label': 'Enlace de recomendación',
  'sales.models.ReferralLink.description':
    "Un ReferralLink es el recurso compartible que distribuye un Referrer: un código único global (clave natural ['code']; los códigos se resuelven sin conocer la organización o el programa) más un destino opcional…",
  'sales.models.ReferralProgram.label': 'Programa de recomendaciones',
  'sales.models.ReferralProgram.description':
    'Un ReferralProgram articula enlaces, interacciones, recomendaciones, acuerdos y excepciones, y contiene los valores PREDETERMINADOS del programa:',
  'sales.models.ReferralTermSnapshot.label':
    'Instantánea de condiciones de recomendación',
  'sales.models.ReferralTouch.label': 'Interacción de recomendación',
  'sales.models.Referrer.label': 'Recomendador',
  'sales.models.Referrer.description':
    'Referrer es un modelo de ROL: vincula una identidad (Profile de smrt-profiles) con la actividad de recomendaciones (ReferralLinks, ReferralTouches y Referrals hacen referencia a referrerId).',
  'sales.models.ReferrerIdentifier.label': 'Identificador de recomendador',
  'sales.models.ReferrerIdentifier.description':
    'Una forma escrita, código, dirección u otro alias de un recomendador verificado por una organización.',
  'sales.models.SalesActivity.label': 'Actividad de ventas',
  'sales.models.SalesActivity.description':
    'SalesActivity es el historial compartido de Leads y Opportunities: contactos humanos (nota, llamada, correo, reunión), próximas acciones (tarea con dueAt/completedAt) y filas de auditoría escritas por el sistema…',
  'sales.models.SalesRepresentative.label': 'Representante de ventas',
  'sales.models.SalesRepresentative.description':
    'SalesRepresentative es un modelo de ROL: vincula una identidad (Profile de smrt-profiles) con la responsabilidad comercial (Leads/Opportunities hacen referencia a ownerRepId).',
} as const;
