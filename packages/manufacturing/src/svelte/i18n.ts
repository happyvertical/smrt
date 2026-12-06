import { defineMessages } from '@happyvertical/smrt-ui/i18n';

/**
 * Message catalog for the manufacturing components. Keys are
 * `manufacturing.<component>.<key>`.
 */
export const M = defineMessages({
  'manufacturing.production_run_status.unknown': 'Unknown status',

  'manufacturing.operation_list.caption': 'Operations',
  'manufacturing.operation_list.empty': 'No operations',
  'manufacturing.operation_list.code': 'Code',
  'manufacturing.operation_list.name': 'Name',
  'manufacturing.operation_list.category': 'Category',
  'manufacturing.operation_list.status': 'Status',
  'manufacturing.operation_list.actions': 'Actions',
  'manufacturing.operation_list.active': 'Active',
  'manufacturing.operation_list.retired': 'Retired',
  'manufacturing.operation_list.none': 'None',
  'manufacturing.operation_list.select_aria': 'Edit operation: {name}',
  'manufacturing.operation_list.retire': 'Retire',
  'manufacturing.operation_list.retire_aria': 'Retire operation: {name}',
  'manufacturing.operation_list.reinstate': 'Reinstate',
  'manufacturing.operation_list.reinstate_aria': 'Reinstate operation: {name}',

  'manufacturing.operation_form.code': 'Code',
  'manufacturing.operation_form.code_edit_help': 'The code cannot be changed.',
  'manufacturing.operation_form.name': 'Name',
  'manufacturing.operation_form.category': 'Category',
  'manufacturing.operation_form.category_help':
    'Optional. Groups operations in lists.',
  'manufacturing.operation_form.qualification': 'Required qualification',
  'manufacturing.operation_form.qualification_help':
    'Optional. The id of the qualification a worker needs to start this operation.',
  'manufacturing.operation_form.submit_add': 'Add operation',
  'manufacturing.operation_form.submit_edit': 'Save changes',
  'manufacturing.operation_form.saving': 'Saving...',
  'manufacturing.operation_form.cancel': 'Cancel',
  'manufacturing.operation_form.error_code': 'Enter a code.',
  'manufacturing.operation_form.error_name': 'Enter a name.',

  'manufacturing.assembly_form.name': 'Name',
  'manufacturing.assembly_form.description': 'Description',
  'manufacturing.assembly_form.category': 'Category',
  'manufacturing.assembly_form.part_reference': 'Part reference',
  'manufacturing.assembly_form.part_reference_help':
    'Optional. Your own drawing or part number, alongside the SKU code.',
  'manufacturing.assembly_form.price': 'Price',
  'manufacturing.assembly_form.price_help': 'Amount in {currency}.',
  'manufacturing.assembly_form.labour': 'Estimated labour (minutes)',
  'manufacturing.assembly_form.labour_help':
    'Whole minutes to build one unit. 0 means not estimated.',
  'manufacturing.assembly_form.operation': 'Default operation',
  'manufacturing.assembly_form.operation_help':
    'Optional. The operation work on this assembly is booked to by default.',
  'manufacturing.assembly_form.operation_none': 'None',
  'manufacturing.assembly_form.operation_retired': '{label} (retired)',
  'manufacturing.assembly_form.operation_unknown': 'Unknown operation ({id})',
  'manufacturing.assembly_form.tags': 'Tags',
  'manufacturing.assembly_form.tags_help':
    'Optional. Separate tags with commas.',
  'manufacturing.assembly_form.submit_add': 'Add assembly',
  'manufacturing.assembly_form.submit_edit': 'Save changes',
  'manufacturing.assembly_form.saving': 'Saving...',
  'manufacturing.assembly_form.cancel': 'Cancel',
  'manufacturing.assembly_form.sku_code': 'Part number',
  'manufacturing.assembly_form.sku_code_help':
    "The code of the assembly's SKU. It must be unique.",
  'manufacturing.assembly_form.error_name': 'Enter a name.',
  'manufacturing.assembly_form.error_sku_code': 'Enter a part number.',
  'manufacturing.assembly_form.error_price':
    'Enter a price of zero or more, with no more decimals than the currency has.',
  'manufacturing.assembly_form.error_labour':
    'Enter a whole number of minutes, zero or more.',

  'manufacturing.assembly_list.caption': 'Assemblies',
  'manufacturing.assembly_list.empty': 'No assemblies',
  'manufacturing.assembly_list.name': 'Name',
  'manufacturing.assembly_list.assembly': 'Assembly',
  'manufacturing.assembly_list.unnamed': 'Unnamed assembly',
  'manufacturing.assembly_list.part_reference': 'Part reference',
  'manufacturing.assembly_list.sku': 'SKU',
  'manufacturing.assembly_list.price': 'Price',
  'manufacturing.assembly_list.labour': 'Labour',
  'manufacturing.assembly_list.bill': 'Bill of materials',
  'manufacturing.assembly_list.select_aria': 'Open assembly: {name}',
  'manufacturing.assembly_list.none': 'None',
  'manufacturing.assembly_list.bill_active': 'Version {version}',
  'manufacturing.assembly_list.bill_missing': 'No active bill',
  'manufacturing.labour.minutes': '{minutes} min',
  'manufacturing.labour.hours_minutes': '{hours} h {minutes} min',
  'manufacturing.labour.not_estimated': 'Not estimated',
  'manufacturing.kind.assembly': 'Sub-assembly',
  'manufacturing.kind.material': 'Material',
  'manufacturing.kind.bought': 'Bought item',
  'manufacturing.kind.missing': 'Missing',
  'manufacturing.bom_editor.caption': 'Bill of materials',
  'manufacturing.bom_editor.empty': 'This bill has no lines yet',
  'manufacturing.bom_editor.component': 'Component',
  'manufacturing.bom_editor.kind': 'Kind',
  'manufacturing.bom_editor.qty_per_unit': 'Quantity per unit',
  'manufacturing.bom_editor.uom': 'Unit',
  'manufacturing.bom_editor.waste_percent': 'Waste %',
  'manufacturing.bom_editor.actions': 'Actions',
  'manufacturing.bom_editor.qty_aria': 'Quantity per unit for {component}',
  'manufacturing.bom_editor.uom_aria': 'Unit for {component}',
  'manufacturing.bom_editor.waste_aria': 'Waste percent for {component}',
  'manufacturing.bom_editor.save': 'Save',
  'manufacturing.bom_editor.save_aria': 'Save line: {component}',
  'manufacturing.bom_editor.remove': 'Remove',
  'manufacturing.bom_editor.remove_aria': 'Remove line: {component}',
  'manufacturing.bom_editor.has_bill': 'Has its own bill',
  'manufacturing.bom_editor.no_bill': 'No active bill',
  'manufacturing.bom_editor.show_bill': 'Show bill',
  'manufacturing.bom_editor.hide_bill': 'Hide bill',
  'manufacturing.bom_editor.show_bill_aria': 'Show the bill of {component}',
  'manufacturing.bom_editor.hide_bill_aria': 'Hide the bill of {component}',
  'manufacturing.bom_editor.sub_bill_label': 'Bill of {component}',
  'manufacturing.bom_editor.loading': 'Loading bill…',
  'manufacturing.bom_editor.load_failed': 'The bill could not be loaded',
  'manufacturing.bom_editor.add_heading': 'Add a line',
  'manufacturing.bom_editor.choose_component': 'Choose a component',
  'manufacturing.bom_editor.add': 'Add line',
  'manufacturing.bom_editor.error_component': 'Choose a component.',
  'manufacturing.bom_editor.error_qty': 'Enter a quantity greater than zero.',
  'manufacturing.bom_editor.error_uom': 'Enter a unit.',
  'manufacturing.bom_editor.error_waste':
    'Enter a waste percent of zero or more.',

  'manufacturing.production_run_list.caption': 'Production runs',
  'manufacturing.production_run_list.empty': 'No production runs',
  'manufacturing.production_run_list.build': 'Build',
  'manufacturing.production_run_list.progress': 'Progress',
  'manufacturing.production_run_list.status': 'Status',
  'manufacturing.production_run_list.report': 'Report completion',
  'manufacturing.production_run_list.progress_value':
    '{completed} of {target} done',
  'manufacturing.production_run_list.qty_aria':
    'Quantity completed for {label}',
  'manufacturing.production_run_list.submit': 'Report',
  'manufacturing.production_run_list.submit_aria':
    'Report a completion for {label}',
  'manufacturing.production_run_list.error_qty':
    'Enter a quantity greater than zero.',
  'manufacturing.production_run_list.error_too_many':
    'Only {remaining} left to build.',
  'manufacturing.production_run_list.error_failed':
    'The completion could not be recorded.',
  'manufacturing.production_run_list.manage': 'Manage run',
  'manufacturing.production_run_list.target_aria':
    'Target quantity for {label}',
  'manufacturing.production_run_list.target_submit': 'Set target',
  'manufacturing.production_run_list.target_submit_aria':
    'Set the target quantity for {label}',
  'manufacturing.production_run_list.error_target':
    'Enter a target greater than zero.',
  'manufacturing.production_run_list.error_target_low':
    'The target cannot be below the {completed} already done.',
  'manufacturing.production_run_list.target_failed':
    'The target could not be changed.',
  'manufacturing.production_run_list.finish': 'Finish',
  'manufacturing.production_run_list.finish_aria': 'Finish {label}',
  'manufacturing.production_run_list.finish_title': 'Finish this run?',
  'manufacturing.production_run_list.finish_message':
    '{label} will be marked done at {completed} of {target}. No more completions can be reported.',
  'manufacturing.production_run_list.finish_confirm': 'Finish run',
  'manufacturing.production_run_list.finish_failed':
    'The run could not be finished.',
  'manufacturing.production_run_list.cancel': 'Cancel run',
  'manufacturing.production_run_list.cancel_aria': 'Cancel {label}',
  'manufacturing.production_run_list.cancel_title': 'Cancel this run?',
  'manufacturing.production_run_list.cancel_message':
    '{label} will be cancelled. Completions already reported stay.',
  'manufacturing.production_run_list.cancel_confirm': 'Cancel run',
  'manufacturing.production_run_list.cancel_keep': 'Keep run',
  'manufacturing.production_run_list.cancel_failed':
    'The run could not be cancelled.',
  'manufacturing.production_run_status.planned': 'Planned',
  'manufacturing.production_run_status.in_progress': 'In progress',
  'manufacturing.production_run_status.done': 'Done',
  'manufacturing.production_run_status.cancelled': 'Cancelled',

  'manufacturing.requirements.label': 'Requirements',
  'manufacturing.requirements.sub_label': 'Building {component} takes',
  'manufacturing.requirements.required': 'Required: {qty} {uom}',
  'manufacturing.requirements.available': 'Available: {qty}',
  'manufacturing.requirements.short': 'Short: {qty}',
  'manufacturing.requirements.covered': 'Covered',
  'manufacturing.requirements.buildable': 'Can be built from its bill',
  'manufacturing.requirements.no_bill': 'No active bill',
  'manufacturing.requirements.totals_caption': 'Totals',
  'manufacturing.requirements.component': 'Component',
  'manufacturing.requirements.total_required': 'Required',
  'manufacturing.requirements.uom': 'Unit',
  'manufacturing.requirements.total_short': 'Short',
  'manufacturing.requirements.empty': 'Nothing is required',
  'manufacturing.requirements.unnamed': 'Unknown component',
});
