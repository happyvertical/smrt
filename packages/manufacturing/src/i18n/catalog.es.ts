/** Authored Spanish interface messages. */
export const spanishMessages: Readonly<Record<string, string>> = {
  'manufacturing.operation_list.caption': 'Operaciones',
  'manufacturing.operation_list.empty': 'No hay operaciones',
  'manufacturing.operation_list.code': 'Código',
  'manufacturing.operation_list.name': 'Nombre',
  'manufacturing.operation_list.category': 'Categoría',
  'manufacturing.operation_list.status': 'Estado',
  'manufacturing.operation_list.actions': 'Acciones',
  'manufacturing.operation_list.active': 'Activo',
  'manufacturing.operation_list.retired': 'Retirado',
  'manufacturing.operation_list.none': 'Ninguno',
  'manufacturing.operation_list.select_aria': 'Editar operación: {name}',
  'manufacturing.operation_list.retire': 'Retirar',
  'manufacturing.operation_list.retire_aria': 'Retirar operación: {name}',
  'manufacturing.operation_list.reinstate': 'Reactivar',
  'manufacturing.operation_list.reinstate_aria': 'Reactivar operación: {name}',
  'manufacturing.operation_form.code': 'Código',
  'manufacturing.operation_form.code_edit_help':
    'El código no se puede cambiar.',
  'manufacturing.operation_form.name': 'Nombre',
  'manufacturing.operation_form.category': 'Categoría',
  'manufacturing.operation_form.category_help':
    'Opcional. Agrupa las operaciones en las listas.',
  'manufacturing.operation_form.qualification': 'Cualificación requerida',
  'manufacturing.operation_form.qualification_help':
    'Opcional. El ID de la cualificación que necesita una persona para iniciar esta operación.',
  'manufacturing.operation_form.submit_add': 'Añadir operación',
  'manufacturing.operation_form.submit_edit': 'Guardar cambios',
  'manufacturing.operation_form.saving': 'Guardando...',
  'manufacturing.operation_form.cancel': 'Cancelar',
  'manufacturing.operation_form.error_code': 'Introduce un código.',
  'manufacturing.operation_form.error_name': 'Introduce un nombre.',
  'manufacturing.assembly_form.name': 'Nombre',
  'manufacturing.assembly_form.description': 'Descripción',
  'manufacturing.assembly_form.category': 'Categoría',
  'manufacturing.assembly_form.part_reference': 'Referencia de pieza',
  'manufacturing.assembly_form.part_reference_help':
    'Opcional. Tu propio número de plano o de pieza, junto al código SKU.',
  'manufacturing.assembly_form.price': 'Precio',
  'manufacturing.assembly_form.price_help': 'Importe en {currency}.',
  'manufacturing.assembly_form.labour': 'Trabajo estimado (minutos)',
  'manufacturing.assembly_form.labour_help':
    'Minutos enteros para fabricar una unidad. 0 indica que no se ha estimado.',
  'manufacturing.assembly_form.operation': 'Operación predeterminada',
  'manufacturing.assembly_form.operation_help':
    'Opcional. La operación a la que se asigna por defecto el trabajo de este conjunto.',
  'manufacturing.assembly_form.operation_none': 'Ninguna',
  'manufacturing.assembly_form.operation_retired': '{label} (retirada)',
  'manufacturing.assembly_form.operation_unknown':
    'Operación desconocida ({id})',
  'manufacturing.assembly_form.tags': 'Etiquetas',
  'manufacturing.assembly_form.tags_help':
    'Opcional. Separa las etiquetas con comas.',
  'manufacturing.assembly_form.submit_add': 'Añadir conjunto',
  'manufacturing.assembly_form.submit_edit': 'Guardar cambios',
  'manufacturing.assembly_form.saving': 'Guardando...',
  'manufacturing.assembly_form.cancel': 'Cancelar',
  'manufacturing.assembly_form.sku_code': 'Número de pieza',
  'manufacturing.assembly_form.sku_code_help':
    'El código SKU del conjunto. Debe ser único.',
  'manufacturing.assembly_form.error_name': 'Introduce un nombre.',
  'manufacturing.assembly_form.error_sku_code': 'Introduce un número de pieza.',
  'manufacturing.assembly_form.error_price':
    'Introduce un precio de cero o más, sin más decimales de los que admite la moneda.',
  'manufacturing.assembly_form.error_labour':
    'Introduce un número entero de minutos, cero o más.',
  'manufacturing.assembly_list.caption': 'Conjuntos',
  'manufacturing.assembly_list.empty': 'No hay conjuntos',
  'manufacturing.assembly_list.name': 'Nombre',
  'manufacturing.assembly_list.assembly': 'Conjunto',
  'manufacturing.assembly_list.unnamed': 'Conjunto sin nombre',
  'manufacturing.assembly_list.part_reference': 'Referencia de pieza',
  'manufacturing.assembly_list.sku': 'SKU',
  'manufacturing.assembly_list.price': 'Precio',
  'manufacturing.assembly_list.labour': 'Trabajo',
  'manufacturing.assembly_list.bill': 'Lista de materiales',
  'manufacturing.assembly_list.select_aria': 'Abrir conjunto: {name}',
  'manufacturing.assembly_list.none': 'Ninguno',
  'manufacturing.assembly_list.bill_active': 'Versión {version}',
  'manufacturing.assembly_list.bill_missing': 'Sin lista activa',
  'manufacturing.labour.minutes': '{minutes} min',
  'manufacturing.labour.hours_minutes': '{hours} h {minutes} min',
  'manufacturing.labour.not_estimated': 'Sin estimar',
  'manufacturing.kind.assembly': 'Subconjunto',
  'manufacturing.kind.material': 'Material',
  'manufacturing.kind.bought': 'Artículo comprado',
  'manufacturing.kind.missing': 'No disponible',
  'manufacturing.bom_editor.caption': 'Lista de materiales',
  'manufacturing.bom_editor.empty': 'Esta lista aún no tiene líneas',
  'manufacturing.bom_editor.component': 'Componente',
  'manufacturing.bom_editor.kind': 'Tipo',
  'manufacturing.bom_editor.qty_per_unit': 'Cantidad por unidad',
  'manufacturing.bom_editor.uom': 'Unidad',
  'manufacturing.bom_editor.waste_percent': 'Merma %',
  'manufacturing.bom_editor.actions': 'Acciones',
  'manufacturing.bom_editor.qty_aria': 'Cantidad por unidad de {component}',
  'manufacturing.bom_editor.uom_aria': 'Unidad de {component}',
  'manufacturing.bom_editor.waste_aria': 'Porcentaje de merma de {component}',
  'manufacturing.bom_editor.save': 'Guardar',
  'manufacturing.bom_editor.save_aria': 'Guardar línea: {component}',
  'manufacturing.bom_editor.remove': 'Quitar',
  'manufacturing.bom_editor.remove_aria': 'Quitar línea: {component}',
  'manufacturing.bom_editor.has_bill': 'Tiene su propia lista',
  'manufacturing.bom_editor.no_bill': 'Sin lista activa',
  'manufacturing.bom_editor.show_bill': 'Mostrar lista',
  'manufacturing.bom_editor.hide_bill': 'Ocultar lista',
  'manufacturing.bom_editor.show_bill_aria': 'Mostrar la lista de {component}',
  'manufacturing.bom_editor.hide_bill_aria': 'Ocultar la lista de {component}',
  'manufacturing.bom_editor.sub_bill_label': 'Lista de {component}',
  'manufacturing.bom_editor.loading': 'Cargando lista…',
  'manufacturing.bom_editor.load_failed': 'No se pudo cargar la lista',
  'manufacturing.bom_editor.add_heading': 'Añadir una línea',
  'manufacturing.bom_editor.choose_component': 'Elige un componente',
  'manufacturing.bom_editor.add': 'Añadir línea',
  'manufacturing.bom_editor.error_component': 'Elige un componente.',
  'manufacturing.bom_editor.error_qty':
    'Introduce una cantidad mayor que cero.',
  'manufacturing.bom_editor.error_uom': 'Introduce una unidad.',
  'manufacturing.bom_editor.error_waste':
    'Introduce un porcentaje de merma de cero o más.',
  'manufacturing.production_run_list.caption': 'Lotes de producción',
  'manufacturing.production_run_list.empty': 'No hay lotes de producción',
  'manufacturing.production_run_list.build': 'Fabricación',
  'manufacturing.production_run_list.progress': 'Progreso',
  'manufacturing.production_run_list.status': 'Estado',
  'manufacturing.production_run_list.report': 'Registrar producción completada',
  'manufacturing.production_run_list.progress_value':
    '{completed} de {target} completado',
  'manufacturing.production_run_list.qty_aria':
    'Cantidad completada de {label}',
  'manufacturing.production_run_list.submit': 'Registrar',
  'manufacturing.production_run_list.submit_aria':
    'Registrar producción completada de {label}',
  'manufacturing.production_run_list.error_qty':
    'Introduce una cantidad mayor que cero.',
  'manufacturing.production_run_list.error_too_many':
    'Solo quedan {remaining} por fabricar.',
  'manufacturing.production_run_list.error_failed':
    'No se pudo registrar la producción completada.',
  'manufacturing.production_run_list.manage': 'Gestionar lote',
  'manufacturing.production_run_list.target_aria':
    'Cantidad objetivo de {label}',
  'manufacturing.production_run_list.target_submit': 'Establecer objetivo',
  'manufacturing.production_run_list.target_submit_aria':
    'Establecer la cantidad objetivo de {label}',
  'manufacturing.production_run_list.error_target':
    'Introduce un objetivo mayor que cero.',
  'manufacturing.production_run_list.error_target_low':
    'El objetivo no puede ser inferior a las {completed} unidades ya completadas.',
  'manufacturing.production_run_list.target_failed':
    'No se pudo cambiar el objetivo.',
  'manufacturing.production_run_list.finish': 'Finalizar',
  'manufacturing.production_run_list.finish_aria': 'Finalizar {label}',
  'manufacturing.production_run_list.finish_title': '¿Finalizar este lote?',
  'manufacturing.production_run_list.finish_message':
    '{label} se marcará como completado con {completed} de {target}. No se podrá registrar más producción completada.',
  'manufacturing.production_run_list.finish_confirm': 'Finalizar lote',
  'manufacturing.production_run_list.finish_failed':
    'No se pudo finalizar el lote.',
  'manufacturing.production_run_list.cancel': 'Cancelar lote',
  'manufacturing.production_run_list.cancel_aria': 'Cancelar {label}',
  'manufacturing.production_run_list.cancel_title': '¿Cancelar este lote?',
  'manufacturing.production_run_list.cancel_message':
    'Se cancelará {label}. Se conservará la producción completada ya registrada.',
  'manufacturing.production_run_list.cancel_confirm': 'Cancelar lote',
  'manufacturing.production_run_list.cancel_keep': 'Conservar lote',
  'manufacturing.production_run_list.cancel_failed':
    'No se pudo cancelar el lote.',
  'manufacturing.production_run_status.planned': 'Planificado',
  'manufacturing.production_run_status.in_progress': 'En curso',
  'manufacturing.production_run_status.done': 'Completado',
  'manufacturing.production_run_status.cancelled': 'Cancelado',
  'manufacturing.requirements.label': 'Necesidades',
  'manufacturing.requirements.sub_label':
    'Para fabricar {component} se necesita',
  'manufacturing.requirements.required': 'Necesario: {qty} {uom}',
  'manufacturing.requirements.available': 'Disponible: {qty}',
  'manufacturing.requirements.short': 'Falta: {qty}',
  'manufacturing.requirements.covered': 'Cubierto',
  'manufacturing.requirements.buildable': 'Se puede fabricar con su lista',
  'manufacturing.requirements.no_bill': 'Sin lista activa',
  'manufacturing.requirements.totals_caption': 'Totales',
  'manufacturing.requirements.component': 'Componente',
  'manufacturing.requirements.total_required': 'Necesario',
  'manufacturing.requirements.uom': 'Unidad',
  'manufacturing.requirements.total_short': 'Falta',
  'manufacturing.requirements.empty': 'No se necesita nada',
  'manufacturing.requirements.unnamed': 'Componente desconocido',
  'manufacturing.metadata.manufacturing_ui_slots.operation_list.label':
    'Lista de operaciones',
  'manufacturing.metadata.manufacturing_ui_slots.operation_list.description':
    'Tabla de operaciones con categoría, estado y acciones para retirar o reactivar',
  'manufacturing.metadata.manufacturing_ui_slots.operation_form.label':
    'Formulario de operación',
  'manufacturing.metadata.manufacturing_ui_slots.operation_form.description':
    'Añade una operación o cambia el nombre y la categoría de una existente',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_list.label':
    'Lista de conjuntos',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_list.description':
    'Tabla de conjuntos con referencia de pieza, SKU, precio y lista de materiales',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_form.label':
    'Formulario de conjunto',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_form.description':
    'Formulario de creación y edición de conjuntos según la política',
  'manufacturing.metadata.manufacturing_ui_slots.bom_editor.label':
    'Editor de listas de materiales',
  'manufacturing.metadata.manufacturing_ui_slots.bom_editor.description':
    'Edita los materiales y subconjuntos de un conjunto; cada subconjunto permite abrir su propia lista',
  'manufacturing.metadata.manufacturing_ui_slots.production_run_list.label':
    'Lista de lotes de producción',
  'manufacturing.metadata.manufacturing_ui_slots.production_run_list.description':
    'Lotes de producción con objetivo, cantidad completada, estado y registro de producción completada',
  'manufacturing.metadata.manufacturing_ui_slots.requirements_tree.label':
    'Árbol de necesidades',
  'manufacturing.metadata.manufacturing_ui_slots.requirements_tree.description':
    'Necesidades desglosadas por nivel de una lista de materiales, con totales, existencias disponibles y faltantes',
  'manufacturing.metadata.manufacturing_module_meta.displayname': 'Fabricación',
  'manufacturing.metadata.manufacturing_module_meta.description':
    'Conjuntos, listas de materiales multinivel, operaciones de ruta, costes y trabajo acumulados, lotes de producción y movimientos de existencias de órdenes de producción',
  'manufacturing.recipes.manufacturing.assemblies.label': 'Conjuntos',
  'manufacturing.recipes.manufacturing.assemblies.summary':
    'Define qué fabricas, qué materiales necesitas y los pasos para hacerlo.',
  'manufacturing.recipes.manufacturing.assemblies.section.label': 'Fabricar',
  'manufacturing.recipes.manufacturing.assemblies.section.description':
    'Fabrica lo que vendes con las piezas que tienes.',
  'manufacturing.recipes.manufacturing.assemblies.nav.assembly.label':
    'Conjuntos',
  'manufacturing.recipes.manufacturing.assemblies.nav.assembly.description':
    'Lo que fabricas, elaborado a partir de piezas.',
  'manufacturing.recipes.manufacturing.assemblies.nav.assembly.noun':
    'conjunto',
  'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.label':
    'Listas de materiales',
  'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.description':
    'Las piezas y cantidades necesarias para cada conjunto.',
  'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.noun':
    'lista de materiales',
  'manufacturing.recipes.manufacturing.assemblies.nav.operation.label':
    'Operaciones',
  'manufacturing.recipes.manufacturing.assemblies.nav.operation.description':
    'Los tipos de trabajo para fabricar algo, como el corte.',
  'manufacturing.recipes.manufacturing.assemblies.options.assembly.fields.estimatedlabourminutes.label':
    'Minutos para fabricar una unidad',
  'manufacturing.recipes.manufacturing.assemblies.options.assembly.fields.defaultoperationid.label':
    'Operación habitual',
  'manufacturing.recipes.manufacturing.assemblies.options.billofmaterials.fields.productid.label':
    'Conjunto',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.bomid.label':
    'Lista de materiales',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.componentskuid.label':
    'Pieza',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.qtyperunit.label':
    'Cantidad por unidad',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.uom.label':
    'Unidad de medida',
  'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.bomid.label':
    'Lista de materiales',
  'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.operationid.label':
    'Operación',
  'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.sequence.label':
    'Número de paso',
  'manufacturing.recipes.manufacturing.production.label': 'Producción',
  'manufacturing.recipes.manufacturing.production.summary':
    'Planifica cuánto fabricar, registra lo producido y lleva cada lote hasta su finalización.',
  'manufacturing.recipes.manufacturing.production.section.label': 'Fabricar',
  'manufacturing.recipes.manufacturing.production.section.description':
    'Fabrica lo que vendes con las piezas que tienes.',
  'manufacturing.recipes.manufacturing.production.nav.productionrun.label':
    'Lotes de producción',
  'manufacturing.recipes.manufacturing.production.nav.productionrun.description':
    'Cada lote que planeas fabricar y su progreso.',
  'manufacturing.recipes.manufacturing.production.nav.productionrun.noun':
    'lote de producción',
  'manufacturing.recipes.manufacturing.production.options.productionrun.fields.bomid.label':
    'Lista de materiales',
  'manufacturing.recipes.manufacturing.production.options.productionrun.fields.targetqty.label':
    'Cantidad que fabricar',
  'manufacturing.recipes.manufacturing.production.options.productionrun.fields.completedqty.label':
    'Cantidad fabricada hasta ahora',
  'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.runid.label':
    'Lote de producción',
  'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.qty.label':
    'Cantidad terminada',
  'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.completedat.label':
    'Fecha de finalización',
  'manufacturing.production_run_status.unknown': 'Estado desconocido',
};
