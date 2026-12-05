/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'marketing.budget_pacing.no_budget_pacing_is_available':
    'No hay seguimiento presupuestario disponible.',
  'marketing.budget_pacing.spent': 'gastado',
  'marketing.budget_pacing.spend_amount': '{amount} gastado',
  'marketing.budget_pacing.no_budget': 'Sin presupuesto',
  'marketing.budget_pacing.budget': 'Presupuesto',
  'marketing.budget_pacing.remaining': 'Restante',
  'marketing.budget_pacing.expected_by_now': 'Previsto hasta ahora',
  'marketing.budget_pacing.variance': 'Desviación',
  'marketing.campaign_detail.select_a_campaign_to_see_its_details':
    'Seleccione una campaña para ver sus detalles.',
  'marketing.campaign_detail.objective': 'Objetivo',
  'marketing.campaign_detail.schedule': 'Calendario',
  'marketing.campaign_detail.budget': 'Presupuesto',
  'marketing.campaign_detail.spend': 'Gasto',
  'marketing.campaign_detail.impressions': 'Impresiones',
  'marketing.campaign_detail.leads': 'Prospectos',
  'marketing.campaign_detail.campaign_channels': 'Canales de campaña',
  'marketing.campaign_detail.executions': 'Ejecuciones',
  'marketing.campaign_detail.budget_pacing': 'Seguimiento presupuestario',
  'marketing.campaign_detail.channel_mix': 'Distribución por canal',
  'marketing.campaign_list.no_campaigns_yet': 'Aún no hay campañas.',
  'marketing.campaign_list.campaign': 'Campaña',
  'marketing.campaign_list.status': 'Estado',
  'marketing.campaign_list.schedule': 'Calendario',
  'marketing.campaign_list.spend_budget': 'Gasto / presupuesto',
  'marketing.campaign_list.channels': 'Canales',
  'marketing.campaign_list.actions': 'Acciones',
  'marketing.campaign_list.of': 'de',
  'marketing.campaign_list.spend_of_budget': '{spent} de {budget}',
  'marketing.campaign_list.view': 'Ver',
  'marketing.channel_mix.channel_mix': 'Distribución por canal',
  'marketing.channel_mix.no_channel_performance_yet':
    'Aún no hay resultados por canal.',
  'marketing.channel_mix.spent': 'gastado',
  'marketing.channel_mix.spend_amount': '{amount} gastado',
  'marketing.channel_mix.of_mix': 'de la distribución',
  'marketing.channel_mix.mix_percentage': '{percentage} de la distribución',
  'marketing.channel_mix.allocation': 'Asignación',
  'marketing.channel_mix.impressions': 'Impresiones',
  'marketing.channel_mix.clicks': 'Clics',
  'marketing.channel_mix.leads': 'Prospectos',
  'marketing.marketing_dashboard.campaigns': 'Campañas',
  'marketing.marketing_dashboard.active': 'activas',
  'marketing.marketing_dashboard.total': 'total',
  'marketing.marketing_dashboard.total_count': '{count} en total',
  'marketing.marketing_dashboard.channels': 'Canales',
  'marketing.marketing_dashboard.linked_executions': 'ejecuciones vinculadas',
  'marketing.marketing_dashboard.leads': 'Prospectos',
  'marketing.marketing_dashboard.conversions': 'conversiones',
  'marketing.marketing_dashboard.reach': 'Alcance',
  'marketing.marketing_dashboard.clicks': 'clics',
  'marketing.marketing_dashboard.spent': 'gastado',
  'marketing.marketing_dashboard.spend_amount': '{amount} gastado',
  'marketing.marketing_dashboard.of': 'de',
  'marketing.marketing_dashboard.budget': 'presupuesto',
  'marketing.marketing_dashboard.budget_amount': 'de {amount} de presupuesto',
  'marketing.defaults.budget_pacing': 'Seguimiento presupuestario',
  'marketing.status.draft': 'Borrador',
  'marketing.status.completed': 'Completado',
  'marketing.status.active': 'Activo',
  'marketing.status.scheduled': 'Programado',
  'marketing.status.paused': 'En pausa',
  'marketing.status.archived': 'Archivado',
  'marketing.status.cancelled': 'Cancelada',
  'marketing.status.on_track': 'Según lo previsto',
  'marketing.status.over_budget': 'Por encima del presupuesto',
  'marketing.channel_mix.spend_share_for_label':
    'Proporción de gasto de {label}',
  'marketing.schedule.no_fixed_schedule': 'Sin calendario fijo',
  'marketing.recipes.campaigns': 'Campañas',
  'marketing.recipes.plan_a_marketing_campaign_set_its_budget_and_dates_choose_where_it_runs_and_see_what_it_brought_in':
    'Planifique una campaña de marketing, establezca su presupuesto y fechas, elija dónde se ejecuta y vea sus resultados.',
  'marketing.recipes.grow': 'Crecimiento',
  'marketing.recipes.bring_in_new_customers_and_reward_the_people_who_help':
    'Atraiga nuevos clientes y recompense a quienes ayudan.',
  'marketing.recipes.every_campaign_with_its_budget_dates_and_where_it_stands':
    'Todas las campañas con su presupuesto, fechas y estado.',
  'marketing.recipes.campaign': 'Campaña',
  'marketing.recipes.campaign_noun': 'campaña',
  'marketing.recipes.channels': 'Canales',
  'marketing.recipes.where_each_campaign_runs_such_as_an_ad_group_or_a_social_post_and_its_share_of_the_budget':
    'Dónde se ejecuta cada campaña, como un grupo de anuncios o una publicación social, y su parte del presupuesto.',
  'marketing.recipes.channel': 'Canal',
  'marketing.recipes.channel_noun': 'canal',
  'marketing.recipes.starts': 'Comienza',
  'marketing.recipes.ends': 'Finaliza',
  'marketing.recipes.budget_cents': 'Presupuesto (centavos)',
  'marketing.recipes.customer': 'Cliente',
  'marketing.recipes.reference': 'Referencia',
  'marketing.recipes.kind': 'Tipo',
  'marketing.recipes.name': 'Nombre',
  'marketing.recipes.budget_share_cents': 'Parte del presupuesto (centavos)',
  'marketing.recipes.from': 'Desde',
  'marketing.recipes.to': 'Hasta',
  'marketing.recipes.spend_cents': 'Gasto (centavos)',
  'marketing.recipes.revenue_cents': 'Ingresos (centavos)',
  'marketing.terms.ad_group': 'Grupo de anuncios',
  'marketing.terms.social_post': 'Publicación social',
  'marketing.terms.message': 'Mensaje',
  'marketing.terms.content': 'Contenido',
  'marketing.terms.event': 'Evento',
  'marketing.terms.referral_program': 'Programa de referencias',
  'marketing.status.planned': 'Planificado',
  'marketing.status.unbudgeted': 'Sin presupuesto',
  'marketing.status.not_started': 'Sin iniciar',
  'marketing.status.behind': 'Con retraso',
  'marketing.status.ahead': 'Adelantado',
  'marketing.status.complete': 'Completo',
  'marketing.fields.campaign.customerid.description':
    'El cliente para el que se ejecuta esta campaña, si lo hay.',
  'marketing.fields.campaign.campaignkey.description':
    'Una referencia corta propia para esta campaña, que permanece igual una vez en uso.',
  'marketing.fields.campaign.name.description': 'Cómo se llama la campaña.',
  'marketing.fields.campaign.objective.description':
    'Lo que se pretende lograr con la campaña, como notoriedad o nuevos prospectos.',
  'marketing.fields.campaign.status.description':
    'El estado de la campaña, desde borrador hasta activa, completada y archivada.',
  'marketing.fields.campaign.startat.description':
    'Cuándo comienza la campaña.',
  'marketing.fields.campaign.endat.description': 'Cuándo termina la campaña.',
  'marketing.fields.campaign.budgetcents.description':
    'El total previsto para gastar en la campaña, en centavos.',
  'marketing.fields.campaign.currency.description':
    'La moneda de todos los importes de esta campaña.',
  'marketing.fields.campaignchannel.campaignid.description':
    'La campaña para la que se utiliza este canal.',
  'marketing.fields.campaignchannel.channelkind.description':
    'El tipo de canal, como grupo de anuncios, publicación social, mensaje, contenido o evento.',
  'marketing.fields.campaignchannel.channelref.description':
    'El nombre o la referencia del canal, para asociarle sus resultados.',
  'marketing.fields.campaignchannel.allocatedbudgetcents.description':
    'La parte del presupuesto de campaña reservada para este canal, en centavos.',
  'marketing.fields.campaignchannel.startat.description':
    'Cuándo comienza este canal, si difiere de la campaña.',
  'marketing.fields.campaignchannel.endat.description':
    'Cuándo termina este canal, si difiere de la campaña.',
  'marketing.fields.campaignchannel.status.description':
    'El estado de este canal, desde planificado hasta activo, completado o cancelado.',
  'marketing.fields.campaignmetricsnapshot.campaignid.description':
    'La campaña a la que pertenecen estos resultados.',
  'marketing.fields.campaignmetricsnapshot.campaignchannelid.description':
    'El canal del que proceden estos resultados. Vacío si abarcan toda la campaña.',
  'marketing.fields.campaignmetricsnapshot.periodstart.description':
    'El primer día del período que abarcan estos resultados.',
  'marketing.fields.campaignmetricsnapshot.periodend.description':
    'El último día del período que abarcan estos resultados.',
  'marketing.fields.campaignmetricsnapshot.spendcents.description':
    'Lo gastado en el período, en centavos.',
  'marketing.fields.campaignmetricsnapshot.impressions.description':
    'Cuántas veces se mostró la campaña.',
  'marketing.fields.campaignmetricsnapshot.clicks.description':
    'Cuántas veces alguien hizo clic para continuar.',
  'marketing.fields.campaignmetricsnapshot.conversions.description':
    'Cuántas personas hicieron lo que pedía la campaña, como comprar.',
  'marketing.fields.campaignmetricsnapshot.leads.description':
    'Cuántos nuevos prospectos se recibieron.',
  'marketing.fields.campaignmetricsnapshot.revenuecents.description':
    'Las ventas generadas durante el período, en centavos, si se conocen.',
  'marketing.fields.campaignmetricsnapshot.source.description':
    'De dónde se comunicaron estos resultados.',
  'marketing.fields.campaignmetricsnapshot.dedupekey.description':
    'La referencia con la que se registra este resultado, para no contar el mismo informe dos veces.',
  'marketing.count.active_one': '{count} activa',
  'marketing.count.active_other': '{count} activas',
  'marketing.count.conversions_one': '{count} conversión',
  'marketing.count.conversions_other': '{count} conversiones',
  'marketing.count.clicks_one': '{count} clic',
  'marketing.count.clicks_other': '{count} clics',
};
