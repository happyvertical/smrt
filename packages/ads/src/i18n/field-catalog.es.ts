/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'ads.fields.AdDeliveryTier.name.label': 'Nombre',
  'ads.fields.AdDeliveryTier.name.description':
    'Cómo se llama el nivel, por ejemplo Patrocinio, Estándar o Propio.',
  'ads.fields.AdDeliveryTier.priority.label': 'Prioridad',
  'ads.fields.AdDeliveryTier.priority.description':
    'El orden en que se prueban los niveles: primero el 1, luego el 2, y así sucesivamente.',
  'ads.fields.AdDeliveryTier.pricingModel.label': 'Modelo de precios',
  'ads.fields.AdDeliveryTier.pricingModel.description':
    'Cómo se cobran los anuncios de este nivel: precio fijo, por mil impresiones, por clic o por venta.',
  'ads.fields.AdDeliveryTier.description.label': 'Descripción',
  'ads.fields.AdDeliveryTier.description.description':
    'Una nota sobre la finalidad de este nivel.',
  'ads.fields.AdEvent.variationId.label': 'Variante del anuncio',
  'ads.fields.AdEvent.zoneId.label': 'Zona',
  'ads.fields.AdEvent.siteId.label': 'Sitio',
  'ads.fields.AdEvent.eventType.label': 'Tipo de evento',
  'ads.fields.AdEvent.timestamp.label': 'Fecha y hora',
  'ads.fields.AdEvent.metadata.label': 'Metadatos',
  'ads.fields.AdFormat.name.label': 'Nombre',
  'ads.fields.AdFormat.name.description':
    'Cómo se llama el tamaño, por ejemplo Leaderboard.',
  'ads.fields.AdFormat.width.label': 'Ancho',
  'ads.fields.AdFormat.width.description': 'El ancho del anuncio, en píxeles.',
  'ads.fields.AdFormat.height.label': 'Alto',
  'ads.fields.AdFormat.height.description': 'El alto del anuncio, en píxeles.',
  'ads.fields.AdFormat.formatType.label': 'Tipo de formato',
  'ads.fields.AdFormat.formatType.description':
    'Qué tipo de anuncio admite este tamaño: una imagen, un texto que se integra con el contenido propio o un vídeo.',
  'ads.fields.AdFormat.description.label': 'Descripción',
  'ads.fields.AdFormat.description.description':
    'Una nota sobre dónde se suele usar este tamaño.',
  'ads.fields.AdGroup.contractId.label': 'Contrato',
  'ads.fields.AdGroup.contractId.description':
    'El contrato de venta de esta campaña, si existe.',
  'ads.fields.AdGroup.tierId.label': 'Nivel de publicación',
  'ads.fields.AdGroup.tierId.description':
    'El nivel de prioridad de la campaña. Los niveles se prueban en orden cuando puede mostrarse más de una campaña.',
  'ads.fields.AdGroup.name.label': 'Nombre',
  'ads.fields.AdGroup.name.description':
    'Cómo llama a la campaña, por ejemplo Rebajas de verano.',
  'ads.fields.AdGroup.verticalSlug.label': 'Identificador de categoría',
  'ads.fields.AdGroup.verticalSlug.description':
    'La categoría de la campaña, por ejemplo retail (comercio minorista).',
  'ads.fields.AdGroup.targeting.label': 'Segmentación',
  'ads.fields.AdGroup.zoneIds.label': 'Zonas',
  'ads.fields.AdGroup.startDate.label': 'Fecha de inicio',
  'ads.fields.AdGroup.startDate.description':
    'El primer día en que puede mostrarse la campaña.',
  'ads.fields.AdGroup.endDate.label': 'Fecha de finalización',
  'ads.fields.AdGroup.endDate.description':
    'El último día en que puede mostrarse la campaña.',
  'ads.fields.AdGroup.dailyBudget.label': 'Presupuesto diario',
  'ads.fields.AdGroup.dailyBudget.description':
    'El gasto máximo diario. La aplicación lo muestra, pero no detiene la campaña por sí sola.',
  'ads.fields.AdGroup.totalBudget.label': 'Presupuesto total',
  'ads.fields.AdGroup.totalBudget.description':
    'El gasto máximo de toda la campaña.',
  'ads.fields.AdGroup.status.label': 'Estado',
  'ads.fields.AdGroup.status.description':
    'El estado de la campaña: draft (borrador), active (activa), paused (pausada) o completed (completada). Solo las campañas activas muestran anuncios.',
  'ads.fields.AdVariation.groupId.label': 'Campaña',
  'ads.fields.AdVariation.groupId.description':
    'La campaña a la que pertenece este anuncio.',
  'ads.fields.AdVariation.formatId.label': 'Formato del anuncio',
  'ads.fields.AdVariation.formatId.description':
    'El tamaño para el que se creó este anuncio.',
  'ads.fields.AdVariation.assetId.label': 'Recurso',
  'ads.fields.AdVariation.assetId.description': 'La imagen que ve el público.',
  'ads.fields.AdVariation.name.label': 'Nombre',
  'ads.fields.AdVariation.name.description':
    'Cómo llama a este anuncio, por ejemplo Versión A, botón azul.',
  'ads.fields.AdVariation.clickUrl.label': 'URL de destino',
  'ads.fields.AdVariation.clickUrl.description':
    'La dirección web a la que se accede al pulsar el anuncio.',
  'ads.fields.AdVariation.altText.label': 'Texto alternativo',
  'ads.fields.AdVariation.altText.description':
    'Unas palabras que describen la imagen para quienes no pueden verla.',
  'ads.fields.AdVariation.weight.label': 'Peso',
  'ads.fields.AdVariation.weight.description':
    'La frecuencia con la que se muestra este anuncio respecto a los demás de su campaña: un anuncio con peso 2 se muestra el doble que uno con peso 1.',
  'ads.fields.AdVariation.status.label': 'Estado',
  'ads.fields.AdVariation.status.description':
    'El estado del anuncio: draft (borrador), active (activo) o paused (pausado). Solo se muestran los anuncios activos.',
  'ads.fields.AdVariation.impressions.label': 'Impresiones',
  'ads.fields.AdVariation.impressions.description':
    'Cuántas veces se ha mostrado el anuncio. La aplicación lleva la cuenta al publicar anuncios y la actualiza un poco después.',
  'ads.fields.AdVariation.clicks.label': 'Clics',
  'ads.fields.AdVariation.clicks.description':
    'Cuántas veces se ha pulsado el anuncio. La aplicación lleva la cuenta al publicar anuncios y la actualiza un poco después.',
} as const;
