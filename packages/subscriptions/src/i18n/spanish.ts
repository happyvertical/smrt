/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'subscriptions.commercial_overview.ok': 'correcto',
  'subscriptions.commercial_overview.usage': 'Uso',
  'subscriptions.commercial_overview.allowance': 'Cupo',
  'subscriptions.commercial_overview.forecast': 'Previsión',
  'subscriptions.commercial_overview.charge': 'Cargo',
  'subscriptions.plan_picker.features': 'funciones',
  'subscriptions.subscription_summary.status': 'Estado',
  'subscriptions.subscription_summary.none': 'ninguno',
  'subscriptions.subscription_summary.features': 'Funciones',
  'subscriptions.subscription_summary.thresholds': 'Umbrales',
  'subscriptions.status.draft': 'Borrador',
  'subscriptions.status.active': 'Activo',
  'subscriptions.status.archived': 'Archivado',
  'subscriptions.status.blocked': 'Bloqueado',
  'subscriptions.status.ok': 'Correcto',
  'subscriptions.status.warn': 'Advertencia',
  'subscriptions.status.observed': 'Observado',
  'subscriptions.status.warned': 'Con advertencia',
  'subscriptions.status.approval_required': 'Se requiere aprobación',
  'subscriptions.status.trialing': 'En prueba',
  'subscriptions.status.past_due': 'Pago vencido',
  'subscriptions.status.canceled': 'Cancelado',
  'subscriptions.status.unpaid': 'Sin pagar',
  'subscriptions.status.none': 'Ninguno',
  'subscriptions.usage_thresholds.label_usage': 'Uso de {label}',
  'subscriptions.interval.hour': 'hora',
  'subscriptions.interval.day': 'día',
  'subscriptions.interval.week': 'semana',
  'subscriptions.interval.month': 'mes',
  'subscriptions.interval.year': 'año',
  'subscriptions.picker.free': 'Gratis',
  'subscriptions.picker.pay_what_you_can': 'Pague lo que pueda',
  'subscriptions.picker.minimum': 'Mínimo {amount} / {interval}',
  'subscriptions.picker.suggested': 'Sugerido {amount} / {interval}',
  'subscriptions.commercial.overview_label': 'Resumen del uso comercial',
  'subscriptions.summary.current_plan': 'Plan actual',
  'subscriptions.summary.ends': 'Finaliza',
  'subscriptions.summary.no_active_plan': 'Sin plan activo',
  'subscriptions.summary.no_expiration': 'Sin vencimiento',
  'subscriptions.summary.period': 'Período de facturación',
  'subscriptions.summary.renews': 'Se renueva',
  'subscriptions.recipes.subscriptions': 'Suscripciones',
  'subscriptions.recipes.sell_plans_that_renew_see_who_is_subscribed_to_which_and_what_their_usage_cost':
    'Venda planes renovables, vea quién se suscribe a cada uno y cuánto cuesta su uso.',
  'subscriptions.recipes.sales': 'Ventas',
  'subscriptions.recipes.customers_orders_and_quotes_everything_you_sell':
    'Clientes, pedidos y cotizaciones: todo lo que vende.',
  'subscriptions.recipes.plans': 'Planes',
  'subscriptions.recipes.the_plans_you_sell_with_their_price_and_how_often_they_bill':
    'Los planes que vende, su precio y su frecuencia de facturación.',
  'subscriptions.recipes.plan': 'Plan',
  'subscriptions.recipes.who_is_subscribed_to_which_plan_and_where_each_one_stands':
    'Quién está suscrito a cada plan y en qué estado está.',
  'subscriptions.recipes.subscription': 'suscripción',
  'subscriptions.recipes.plan_versions': 'Versiones del plan',
  'subscriptions.recipes.every_set_of_terms_a_plan_has_had_and_from_when_each_applied':
    'Cada conjunto de condiciones de un plan y desde cuándo se aplicó.',
  'subscriptions.recipes.plan_version': 'Versión del plan',
  'subscriptions.recipes.charges': 'Cargos',
  'subscriptions.recipes.what_each_subscriber_used_and_what_it_cost_them':
    'Lo que usó cada suscriptor y cuánto le costó.',
  'subscriptions.recipes.charge': 'cargo',
  'subscriptions.recipes.plan_code': 'Código del plan',
  'subscriptions.recipes.price_in_cents': 'Precio (en centavos)',
  'subscriptions.recipes.billed_every': 'Facturado cada',
  'subscriptions.recipes.how_it_is_priced': 'Cómo se fija el precio',
  'subscriptions.recipes.minimum_in_cents': 'Mínimo (en centavos)',
  'subscriptions.recipes.suggested_in_cents': 'Sugerido (en centavos)',
  'subscriptions.recipes.position_in_list': 'Posición en la lista',
  'subscriptions.recipes.version_number': 'Número de versión',
  'subscriptions.recipes.in_force_from': 'Vigente desde',
  'subscriptions.recipes.started_on': 'Iniciado el',
  'subscriptions.recipes.current_period_starts': 'Inicio del período actual',
  'subscriptions.recipes.current_period_ends': 'Fin del período actual',
  'subscriptions.recipes.trial_ends': 'Fin de prueba',
  'subscriptions.recipes.cancel_at_end_of_period':
    'Cancelar al final del período',
  'subscriptions.recipes.cancelled_on': 'Cancelado el',
  'subscriptions.recipes.agreed_amount_in_cents':
    'Importe acordado (en centavos)',
  'subscriptions.recipes.subscriber_type': 'Tipo de suscriptor',
  'subscriptions.recipes.outside_subscriber': 'Suscriptor externo',
  'subscriptions.recipes.what_was_used': 'Qué se usó',
  'subscriptions.recipes.how_much': 'Cuánto',
  'subscriptions.recipes.amount_in_cents': 'Importe (en centavos)',
  'subscriptions.recipes.approved_on': 'Aprobado el',
  'subscriptions.recipes.service': 'Servicio',
  'subscriptions.status.incomplete': 'Incompleta',
  'subscriptions.picker.features_one': '{count} función',
  'subscriptions.picker.features_other': '{count} funciones',
  'subscriptions.fields.billingcheckoutsession.targettenantid.description':
    'El inquilino para el que la aplicación creó la sesión.',
  'subscriptions.fields.subscriptionplan.plankey.description':
    'Un código corto que identifica el plan, como starter o pro.',
  'subscriptions.fields.subscriptionplan.name.description':
    'El nombre del plan, tal como lo ven los clientes.',
  'subscriptions.fields.subscriptionplan.description.description':
    'Una o dos frases sobre lo que ofrece el plan.',
  'subscriptions.fields.subscriptionplan.status.description':
    'Si el plan es un borrador, está a la venta (activo) o archivado.',
  'subscriptions.fields.subscriptionplan.sortorder.description':
    'La posición del plan en la lista; los números más bajos aparecen primero.',
  'subscriptions.fields.subscriptionplan.priceamount.description':
    'El coste del plan por período de facturación, en centavos y como entero.',
  'subscriptions.fields.subscriptionplan.currency.description':
    'La moneda del precio, como USD.',
  'subscriptions.fields.subscriptionplan.billinginterval.description':
    'La frecuencia de facturación del suscriptor: diaria, semanal, mensual o anual.',
  'subscriptions.fields.subscriptionplan.pricingmode.description':
    'Si el plan es gratuito, tiene un precio fijo o permite al suscriptor elegir cuánto pagar. No puede cambiar una vez guardado el plan.',
  'subscriptions.fields.subscriptionplan.minimumamount.description':
    'En un plan de pago libre, el mínimo que puede pagar un suscriptor, en centavos.',
  'subscriptions.fields.subscriptionplan.suggestedamount.description':
    'En un plan de pago libre, el importe sugerido al suscriptor, en centavos.',
  'subscriptions.fields.subscriptionplanversion.planid.description':
    'El plan al que pertenece esta versión.',
  'subscriptions.fields.subscriptionplanversion.plankey.description':
    'El código del plan al publicarse esta versión.',
  'subscriptions.fields.subscriptionplanversion.version.description':
    'El número de versión del plan, comenzando por 1.',
  'subscriptions.fields.subscriptionplanversion.effectivefrom.description':
    'La fecha y hora desde las que se aplican estas condiciones.',
  'subscriptions.fields.subscriptionplanversion.name.description':
    'El nombre del plan al publicarse esta versión.',
  'subscriptions.fields.subscriptionplanversion.status.description':
    'Si el plan era un borrador, estaba a la venta (activo) o archivado en esta versión.',
  'subscriptions.fields.subscriptionplanversion.priceamount.description':
    'El coste del plan por período de facturación en esta versión, en centavos.',
  'subscriptions.fields.subscriptionplanversion.currency.description':
    'La moneda del precio, como USD.',
  'subscriptions.fields.subscriptionplanversion.billinginterval.description':
    'La frecuencia de facturación del suscriptor: diaria, semanal, mensual o anual.',
  'subscriptions.fields.subscriptionplanversion.pricingmode.description':
    'Si el plan era gratuito, tenía un precio fijo o permitía al suscriptor elegir cuánto pagar.',
  'subscriptions.fields.subscriptionplanversion.minimumamount.description':
    'En un plan de pago libre, el mínimo que podía pagar un suscriptor, en centavos.',
  'subscriptions.fields.subscriptionplanversion.suggestedamount.description':
    'En un plan de pago libre, el importe sugerido al suscriptor, en centavos.',
  'subscriptions.fields.tenantsubscription.subscriberkind.description':
    'Si el suscriptor es su propio espacio de trabajo (tenant) o un cliente externo (external).',
  'subscriptions.fields.tenantsubscription.subscriberexternalid.description':
    'La identidad del suscriptor externo cuando el tipo de suscriptor es external.',
  'subscriptions.fields.tenantsubscription.planid.description':
    'El plan de esta suscripción.',
  'subscriptions.fields.tenantsubscription.status.description':
    'El estado de la suscripción: incompleta, en prueba, activa, con pago vencido, sin pagar o cancelada.',
  'subscriptions.fields.tenantsubscription.startedat.description':
    'El día en que comenzó la suscripción.',
  'subscriptions.fields.tenantsubscription.currentperiodstart.description':
    'Cuándo comenzó el período de facturación actual.',
  'subscriptions.fields.tenantsubscription.currentperiodend.description':
    'Cuándo termina el período de facturación actual y vence el siguiente.',
  'subscriptions.fields.tenantsubscription.trialendsat.description':
    'Cuándo termina la prueba gratuita, si la hay.',
  'subscriptions.fields.tenantsubscription.cancelatperiodend.description':
    'Marque esto para dejar que la suscripción termine al final del período actual en lugar de renovarla.',
  'subscriptions.fields.tenantsubscription.canceledat.description':
    'Cuándo se canceló la suscripción.',
  'subscriptions.fields.tenantsubscription.agreedamount.description':
    'En un plan de pago libre, el importe elegido por el suscriptor, en centavos.',
  'subscriptions.fields.tenantsubscription.planversionid.description':
    'La versión de las condiciones del plan aplicable a esta suscripción en el período actual. Se mantiene actualizada automáticamente.',
  'subscriptions.fields.clientcharge.provider.description':
    'Quién proporcionó el servicio utilizado.',
  'subscriptions.fields.clientcharge.servicekey.description':
    'El servicio utilizado.',
  'subscriptions.fields.clientcharge.metrickey.description':
    'Qué se utilizó, como mensajes enviados o minutos de audio.',
  'subscriptions.fields.clientcharge.quantity.description':
    'Cuánto se utilizó.',
  'subscriptions.fields.clientcharge.amount.description':
    'Su coste, en centavos.',
  'subscriptions.fields.clientcharge.currency.description':
    'La moneda del importe, como USD.',
  'subscriptions.fields.clientcharge.status.description':
    'El estado del cargo: borrador, aprobado o ajustado.',
  'subscriptions.fields.clientcharge.approvedat.description':
    'Cuándo se aprobó el cargo.',
};
