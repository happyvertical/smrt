/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'manufacturing.fields.Assembly.productType.label': 'Tipo de producto',
  'manufacturing.fields.Assembly.estimatedLabourMinutes.label':
    'Trabajo estimado (minutos)',
  'manufacturing.fields.Assembly.estimatedLabourMinutes.description':
    'Los minutos aproximados que se tarda en fabricar una unidad.',
  'manufacturing.fields.Assembly.defaultOperationId.label':
    'Operación predeterminada',
  'manufacturing.fields.Assembly.defaultOperationId.description':
    'El tipo de trabajo que suele asignarse a este ensamblaje.',
  'manufacturing.fields.Assembly.partReference.label': 'Referencia de pieza',
  'manufacturing.fields.Assembly.partReference.description':
    'Su número de plano o de pieza para este ensamblaje.',
  'manufacturing.fields.BillOfMaterials.productId.label': 'Producto',
  'manufacturing.fields.BillOfMaterials.productId.description':
    'El ensamblaje para el que se utiliza esta lista de materiales.',
  'manufacturing.fields.BillOfMaterials.version.label': 'Versión',
  'manufacturing.fields.BillOfMaterials.version.description':
    'El número de revisión, para poder cambiar una lista y conservar la anterior.',
  'manufacturing.fields.BillOfMaterials.effectiveDate.label':
    'Fecha de vigencia',
  'manufacturing.fields.BillOfMaterials.effectiveDate.description':
    'El día en que empieza a utilizarse esta lista.',
  'manufacturing.fields.BillOfMaterials.status.label': 'Estado',
  'manufacturing.fields.BillOfMaterials.status.description':
    'Si esta lista es un borrador, está en uso o está retirada.',
  'manufacturing.fields.BillOfMaterials.notes.label': 'Notas',
  'manufacturing.fields.BillOfMaterials.notes.description':
    'Lo que deben saber las personas que lo fabrican.',
  'manufacturing.fields.BillOfMaterials.currency.label': 'Moneda',
  'manufacturing.fields.BomLine.bomId.label': 'Lista de materiales',
  'manufacturing.fields.BomLine.bomId.description':
    'La lista de materiales a la que pertenece esta línea.',
  'manufacturing.fields.BomLine.componentSkuId.label': 'SKU del componente',
  'manufacturing.fields.BomLine.componentSkuId.description':
    'La pieza que forma parte del ensamblaje.',
  'manufacturing.fields.BomLine.qtyPerUnit.label': 'Cantidad por unidad',
  'manufacturing.fields.BomLine.qtyPerUnit.description':
    'La cantidad de esta pieza que se utiliza en una unidad.',
  'manufacturing.fields.BomLine.uom.label': 'Unidad de medida',
  'manufacturing.fields.BomLine.uom.description':
    'La unidad en que se cuenta la cantidad, por ejemplo unidades o kilogramos.',
  'manufacturing.fields.BomLine.wastePercent.label':
    'Porcentaje de desperdicio',
  'manufacturing.fields.BomLine.notes.label': 'Notas',
  'manufacturing.fields.Operation.code.label': 'Código',
  'manufacturing.fields.Operation.code.description':
    'Un código corto para este tipo de trabajo.',
  'manufacturing.fields.Operation.name.label': 'Nombre',
  'manufacturing.fields.Operation.name.description':
    'Cómo se llama este tipo de trabajo, por ejemplo corte.',
  'manufacturing.fields.Operation.category.label': 'Categoría',
  'manufacturing.fields.Operation.category.description':
    'Un grupo para reunir trabajos similares.',
  'manufacturing.fields.Operation.isActive.label': 'Activo',
  'manufacturing.fields.Operation.requiredQualificationId.label':
    'Cualificación requerida',
  'manufacturing.fields.ProductionRun.bomId.label': 'Lista de materiales',
  'manufacturing.fields.ProductionRun.bomId.description':
    'La lista de materiales que utiliza este lote de producción.',
  'manufacturing.fields.ProductionRun.targetQty.label': 'Cantidad prevista',
  'manufacturing.fields.ProductionRun.targetQty.description':
    'Cuántas unidades se prevé fabricar.',
  'manufacturing.fields.ProductionRun.completedQty.label':
    'Cantidad completada',
  'manufacturing.fields.ProductionRun.completedQty.description':
    'Cuántas unidades se han terminado hasta ahora.',
  'manufacturing.fields.ProductionRun.status.label': 'Estado',
  'manufacturing.fields.ProductionRun.status.description':
    'Si el lote está planificado, en curso, terminado o cancelado.',
  'manufacturing.fields.ProductionRunCompletion.runId.label':
    'Lote de producción',
  'manufacturing.fields.ProductionRunCompletion.runId.description':
    'El lote de producción al que pertenece este registro.',
  'manufacturing.fields.ProductionRunCompletion.qty.label': 'Cantidad',
  'manufacturing.fields.ProductionRunCompletion.qty.description':
    'Cuántas unidades se terminaron según este registro.',
  'manufacturing.fields.ProductionRunCompletion.completedAt.label':
    'Fecha de finalización',
  'manufacturing.fields.ProductionRunCompletion.completedAt.description':
    'Cuándo se terminaron las unidades de este registro.',
  'manufacturing.fields.RoutingStep.bomId.label': 'Lista de materiales',
  'manufacturing.fields.RoutingStep.bomId.description':
    'La lista de materiales a la que pertenece este paso.',
  'manufacturing.fields.RoutingStep.operationId.label': 'Operación',
  'manufacturing.fields.RoutingStep.operationId.description':
    'El tipo de trabajo que se realiza en este paso.',
  'manufacturing.fields.RoutingStep.sequence.label': 'Secuencia',
  'manufacturing.fields.RoutingStep.sequence.description':
    'El orden de este paso, empezando por 1.',
  'manufacturing.fields.RoutingStep.estimatedMinutes.label':
    'Minutos estimados',
  'manufacturing.fields.RoutingStep.estimatedMinutes.description':
    'Los minutos aproximados que tarda este paso.',
  'manufacturing.fields.RoutingStep.notes.label': 'Notas',
} as const;
