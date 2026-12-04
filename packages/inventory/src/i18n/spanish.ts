/** Exact Spanish defaults; named placeholders match the English catalog. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'inventory.adjust_stock_form.adjust_stock': 'Ajustar existencias',
  'inventory.adjust_stock_form.sku': 'SKU:',
  'inventory.adjust_stock_form.location': '· Ubicación:',
  'inventory.adjust_stock_form.quantity_adjustment': 'Ajuste de cantidad',
  'inventory.adjust_stock_form.reason': 'Motivo',
  'inventory.adjust_stock_form.note': 'Nota',
  'inventory.adjust_stock_form.stock_adjusted': 'Existencias ajustadas',
  'inventory.adjust_stock_form.saving': 'Guardando…',
  'inventory.location_form.inventory_location': 'Ubicación de inventario',
  'inventory.location_form.code': 'Código',
  'inventory.location_form.name': 'Nombre',
  'inventory.location_form.kind': 'Tipo',
  'inventory.location_form.place_id': 'ID del lugar',
  'inventory.location_form.active': 'Activo',
  'inventory.location_form.location_saved': 'Ubicación guardada',
  'inventory.location_form.saving': 'Guardando…',
  'inventory.location_form.save_location': 'Guardar ubicación',
  'inventory.location_list.inventory_locations': 'Ubicaciones de inventario',
  'inventory.location_list.code': 'Código',
  'inventory.location_list.name': 'Nombre',
  'inventory.location_list.kind': 'Tipo',
  'inventory.location_list.status': 'Estado',
  'inventory.location_list.actions': 'Acciones',
  'inventory.location_list.active': 'Activo',
  'inventory.location_list.inactive': 'Inactivo',
  'inventory.location_list.edit': 'Editar',
  'inventory.location_list.no_inventory_locations':
    'No hay ubicaciones de inventario',
  'inventory.movement_history.stock_movement_history':
    'Historial de movimientos de existencias',
  'inventory.movement_history.when': 'Cuándo',
  'inventory.movement_history.location': 'Ubicación',
  'inventory.movement_history.sku': 'SKU',
  'inventory.movement_history.from': 'Desde',
  'inventory.movement_history.to': 'Hasta',
  'inventory.movement_history.quantity': 'Cantidad',
  'inventory.movement_history.reason': 'Motivo',
  'inventory.movement_history.actor': 'Actor',
  'inventory.movement_history.source': 'Origen',
  'inventory.movement_history.note': 'Nota',
  'inventory.movement_history.outside_inventory': 'Fuera del inventario',
  'inventory.movement_history.unattributed': 'Sin atribuir',
  'inventory.movement_history.no_stock_movements':
    'No hay movimientos de existencias',
  'inventory.stock_levels.stock_levels_by_location':
    'Existencias por ubicación',
  'inventory.stock_levels.location': 'Ubicación',
  'inventory.stock_levels.sku': 'SKU',
  'inventory.stock_levels.state': 'Estado',
  'inventory.stock_levels.quantity': 'Cantidad',
  'inventory.stock_levels.reorder_point': 'Punto de reposición',
  'inventory.stock_levels.reorder_quantity': 'Cantidad de reposición',
  'inventory.stock_levels.status': 'Estado',
  'inventory.stock_levels.low_stock': 'Existencias bajas',
  'inventory.stock_levels.no_stock_levels': 'No hay existencias',
  'inventory.adjust_stock_form.choose_a_sku_and_location_a_non_zero_quantity_and_a_reason':
    'Elija un SKU y una ubicación, una cantidad distinta de cero y un motivo.',
  'inventory.adjust_stock_form.unable_to_adjust_stock':
    'No se pudieron ajustar las existencias.',
  'inventory.location_form.code_name_and_kind_are_required':
    'El código, el nombre y el tipo son obligatorios.',
  'inventory.location_form.unable_to_save_location':
    'No se pudo guardar la ubicación.',
  'inventory.status.available': 'Disponible',
  'inventory.status.damaged': 'Dañado',
  'inventory.recipes.inventory': 'Inventario',
  'inventory.recipes.keep_count_of_how_many_of_each_product_you_have':
    'Lleve la cuenta de cuántas unidades tiene de cada producto.',
  'inventory.recipes.catalog': 'Catálogo',
  'inventory.recipes.products_ingredients_and_the_stock_you_hold':
    'Productos, ingredientes y existencias disponibles.',
  'inventory.recipes.stock_levels': 'Existencias',
  'inventory.recipes.how_much_of_each_item_you_have_on_hand_right_now':
    'La cantidad de cada artículo disponible actualmente.',
  'inventory.recipes.stock_entry': 'registro de existencias',
  'inventory.recipes.locations': 'Ubicaciones',
  'inventory.recipes.the_places_you_keep_stock_like_shelves_rooms_or_vans':
    'Los lugares donde guarda existencias, como estantes, salas o vehículos.',
  'inventory.recipes.stock_movements': 'Movimientos de existencias',
  'inventory.recipes.every_time_stock_came_in_went_out_or_moved':
    'Cada entrada, salida o traslado de existencias.',
  'inventory.status.allocated': 'Asignado',
  'inventory.status.wip': 'Trabajo en curso',
  'inventory.status.qc_hold': 'Retenido para control de calidad',
  'inventory.fields.inventorylocation.code.description':
    'Un código corto del lugar de almacenamiento, por ejemplo MAIN.',
  'inventory.fields.inventorylocation.name.description':
    'Cómo llama al lugar, por ejemplo Almacén principal.',
  'inventory.fields.inventorylocation.kind.description':
    'El tipo de lugar, por ejemplo almacén o zona de producción.',
  'inventory.fields.lot.skuid.description':
    'El artículo al que pertenece este lote, si está catalogado.',
  'inventory.fields.lot.kind.description':
    'Si se trata de un lote (lot) o de una unidad individual (serial).',
  'inventory.fields.lot.lotnumber.description':
    'El código de lote, lote de proveedor o número de serie.',
  'inventory.fields.lot.searchkey.description':
    'El número normalizado, utilizado para búsquedas.',
  'inventory.fields.lot.identitykey.description':
    'Identidad interna que evita crear lotes duplicados.',
  'inventory.fields.lot.uniquenumber.description':
    'Si el número debe ser único para este artículo.',
  'inventory.fields.lot.receivedqty.description':
    'Cuántas unidades entraron en la recepción.',
  'inventory.fields.lot.unit.description': 'La unidad de medida.',
  'inventory.fields.lot.sourcetype.description':
    'El tipo de registro que recibió este lote.',
  'inventory.fields.lot.sourceid.description':
    'El registro que recibió este lote.',
  'inventory.fields.lot.attributes.description':
    'Otros datos de interés sobre este lote, guardados como JSON.',
  'inventory.fields.lot.status.description':
    'El estado del lote: activo, en cuarentena, consumido o anulado.',
  'inventory.fields.lot.receivedat.description': 'Cuándo se recibió el lote.',
  'inventory.fields.lotcorrection.kind.description': 'Qué se corrigió.',
  'inventory.fields.lotcorrection.field.description':
    'Qué atributo cambió, si lo hubo.',
  'inventory.fields.lotcorrection.oldvalue.description': 'El valor anterior.',
  'inventory.fields.lotcorrection.newvalue.description': 'El valor actual.',
  'inventory.fields.lotcorrection.reason.description': 'Por qué se corrigió.',
  'inventory.fields.lotcorrection.correctedat.description':
    'Cuándo se corrigió.',
  'inventory.fields.lotdocument.role.description':
    'La finalidad del documento, por ejemplo certificado.',
  'inventory.fields.lotdocument.attachedat.description': 'Cuándo se adjuntó.',
  'inventory.fields.lotstocklevel.skuid.description':
    'El artículo al que pertenece el lote.',
  'inventory.fields.lotstocklevel.locationid.description':
    'Dónde se guarda el lote.',
  'inventory.fields.lotstocklevel.state.description':
    'El estado de estas existencias: available, allocated, wip, qc_hold o damaged.',
  'inventory.fields.lotstocklevel.qty.description':
    'Cantidad de unidades en este estado.',
  'inventory.fields.lotusage.consumertype.description':
    'El tipo de registro que utilizó el lote.',
  'inventory.fields.lotusage.consumerid.description':
    'El registro que utilizó el lote.',
  'inventory.fields.lotusage.qty.description': 'Cuánto se utilizó.',
  'inventory.fields.lotusage.unit.description': 'La unidad de medida.',
  'inventory.fields.lotusage.status.description':
    'Si el vínculo sigue vigente: activo o desvinculado.',
  'inventory.fields.lotusage.linkedat.description':
    'Cuándo se vinculó el lote.',
  'inventory.fields.lotusage.unlinkreason.description':
    'Por qué se eliminó el vínculo.',
  'inventory.fields.lotusage.movementid.description':
    'El movimiento de existencias de este uso, si lo hay.',
  'inventory.fields.stocklevel.skuid.description': 'El artículo que se cuenta.',
  'inventory.fields.stocklevel.locationid.description':
    'Dónde se guardan las existencias.',
  'inventory.fields.stocklevel.state.description':
    'El estado de estas existencias: available, allocated, wip, qc_hold o damaged.',
  'inventory.fields.stocklevel.qty.description':
    'Cantidad de unidades en este estado.',
  'inventory.fields.stockmovement.skuid.description':
    'El artículo que se movió.',
  'inventory.fields.stockmovement.locationid.description':
    'El lugar donde se movió.',
  'inventory.fields.stockmovement.lotid.description':
    'El lote que se movió, si se realiza seguimiento por lote.',
  'inventory.fields.stockmovement.fromstate.description':
    'El estado anterior, por ejemplo disponible o dañado.',
  'inventory.fields.stockmovement.tostate.description':
    'El estado al que pasó.',
  'inventory.fields.stockmovement.qty.description':
    'Cuántas unidades se movieron.',
  'inventory.fields.stockmovement.reasoncode.description':
    'Por qué se movió, por ejemplo ajuste, venta o devolución.',
  'inventory.fields.stockmovement.note.description':
    'Cualquier cosa que convenga recordar sobre este movimiento.',
  'inventory.fields.stockmovement.occurredat.description': 'Cuándo ocurrió.',
  'inventory.display.unknown_item': 'Artículo desconocido',
};
