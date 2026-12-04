/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'manufacturing.fields.Assembly.productType.label': 'Product type',
  'manufacturing.fields.Assembly.estimatedLabourMinutes.label':
    'Estimated labour (minutes)',
  'manufacturing.fields.Assembly.estimatedLabourMinutes.description':
    'About how many minutes it takes to make one.',
  'manufacturing.fields.Assembly.defaultOperationId.label': 'Default operation',
  'manufacturing.fields.Assembly.defaultOperationId.description':
    'The kind of work usually booked to this assembly.',
  'manufacturing.fields.Assembly.partReference.label': 'Part reference',
  'manufacturing.fields.Assembly.partReference.description':
    'Your own drawing or part number for this assembly.',
  'manufacturing.fields.BillOfMaterials.productId.label': 'Product',
  'manufacturing.fields.BillOfMaterials.productId.description':
    'The assembly this list of parts is for.',
  'manufacturing.fields.BillOfMaterials.version.label': 'Version',
  'manufacturing.fields.BillOfMaterials.version.description':
    'The revision number, so you can change a list and keep the old one.',
  'manufacturing.fields.BillOfMaterials.effectiveDate.label': 'Effective date',
  'manufacturing.fields.BillOfMaterials.effectiveDate.description':
    'The day this list starts to be used.',
  'manufacturing.fields.BillOfMaterials.status.label': 'Status',
  'manufacturing.fields.BillOfMaterials.status.description':
    'Whether this list is a draft, in use or retired.',
  'manufacturing.fields.BillOfMaterials.notes.label': 'Notes',
  'manufacturing.fields.BillOfMaterials.notes.description':
    'Anything people making it should know.',
  'manufacturing.fields.BillOfMaterials.currency.label': 'Currency',
  'manufacturing.fields.BomLine.bomId.label': 'Bill of materials',
  'manufacturing.fields.BomLine.bomId.description':
    'The list of parts this line belongs to.',
  'manufacturing.fields.BomLine.componentSkuId.label': 'Component SKU',
  'manufacturing.fields.BomLine.componentSkuId.description':
    'The part that goes into the assembly.',
  'manufacturing.fields.BomLine.qtyPerUnit.label': 'Quantity per unit',
  'manufacturing.fields.BomLine.qtyPerUnit.description':
    'How much of this part goes into one unit.',
  'manufacturing.fields.BomLine.uom.label': 'Unit of measure',
  'manufacturing.fields.BomLine.uom.description':
    'What the amount is counted in, such as each or kilograms.',
  'manufacturing.fields.BomLine.wastePercent.label': 'Waste percentage',
  'manufacturing.fields.BomLine.notes.label': 'Notes',
  'manufacturing.fields.Operation.code.label': 'Code',
  'manufacturing.fields.Operation.code.description':
    'A short code for this kind of work.',
  'manufacturing.fields.Operation.name.label': 'Name',
  'manufacturing.fields.Operation.name.description':
    'What this kind of work is called, such as cutting.',
  'manufacturing.fields.Operation.category.label': 'Category',
  'manufacturing.fields.Operation.category.description':
    'A group to sort similar work together.',
  'manufacturing.fields.Operation.isActive.label': 'Active',
  'manufacturing.fields.Operation.requiredQualificationId.label':
    'Required qualification',
  'manufacturing.fields.ProductionRun.bomId.label': 'Bill of materials',
  'manufacturing.fields.ProductionRun.bomId.description':
    'The list of parts this run makes from.',
  'manufacturing.fields.ProductionRun.targetQty.label': 'Target quantity',
  'manufacturing.fields.ProductionRun.targetQty.description':
    'How many you plan to make.',
  'manufacturing.fields.ProductionRun.completedQty.label': 'Completed quantity',
  'manufacturing.fields.ProductionRun.completedQty.description':
    'How many have been finished so far.',
  'manufacturing.fields.ProductionRun.status.label': 'Status',
  'manufacturing.fields.ProductionRun.status.description':
    'Whether the run is planned, under way, done or cancelled.',
  'manufacturing.fields.ProductionRunCompletion.runId.label': 'Production run',
  'manufacturing.fields.ProductionRunCompletion.runId.description':
    'The production run this batch belongs to.',
  'manufacturing.fields.ProductionRunCompletion.qty.label': 'Quantity',
  'manufacturing.fields.ProductionRunCompletion.qty.description':
    'How many were finished in this batch.',
  'manufacturing.fields.ProductionRunCompletion.completedAt.label':
    'Completed at',
  'manufacturing.fields.ProductionRunCompletion.completedAt.description':
    'When this batch was finished.',
  'manufacturing.fields.RoutingStep.bomId.label': 'Bill of materials',
  'manufacturing.fields.RoutingStep.bomId.description':
    'The list of parts this step is part of.',
  'manufacturing.fields.RoutingStep.operationId.label': 'Operation',
  'manufacturing.fields.RoutingStep.operationId.description':
    'The kind of work done in this step.',
  'manufacturing.fields.RoutingStep.sequence.label': 'Sequence',
  'manufacturing.fields.RoutingStep.sequence.description':
    'The order of this step, starting at 1.',
  'manufacturing.fields.RoutingStep.estimatedMinutes.label':
    'Estimated minutes',
  'manufacturing.fields.RoutingStep.estimatedMinutes.description':
    'About how many minutes this step takes.',
  'manufacturing.fields.RoutingStep.notes.label': 'Notes',
} as const;
