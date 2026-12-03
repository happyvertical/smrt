/** Framework-owned metadata; record and protocol values remain unchanged. */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const metadataMessages = defineMessages({
  'manufacturing.metadata.manufacturing_ui_slots.operation_list.label':
    'Operation List',
  'manufacturing.metadata.manufacturing_ui_slots.operation_list.description':
    'Table of operations with category, status and retire or reinstate actions',
  'manufacturing.metadata.manufacturing_ui_slots.operation_form.label':
    'Operation Form',
  'manufacturing.metadata.manufacturing_ui_slots.operation_form.description':
    'Add an operation, or rename and recategorize an existing one',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_list.label':
    'Assembly List',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_list.description':
    'Table of assemblies with part reference, SKU, price and bill',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_form.label':
    'Assembly Form',
  'manufacturing.metadata.manufacturing_ui_slots.assembly_form.description':
    'Policy-driven create and edit form for an assembly',
  'manufacturing.metadata.manufacturing_ui_slots.bom_editor.label':
    'Bill of Materials Editor',
  'manufacturing.metadata.manufacturing_ui_slots.bom_editor.description':
    "Edits an assembly's bill: materials and sub-assemblies, each sub-assembly expandable to its own bill",
  'manufacturing.metadata.manufacturing_ui_slots.production_run_list.label':
    'Production Run List',
  'manufacturing.metadata.manufacturing_ui_slots.production_run_list.description':
    'Production runs with target, completed quantity and status, and completion reporting',
  'manufacturing.metadata.manufacturing_ui_slots.requirements_tree.label':
    'Requirements Tree',
  'manufacturing.metadata.manufacturing_ui_slots.requirements_tree.description':
    "A bill's exploded requirements by level, with totals and available and short stock",
  'manufacturing.metadata.manufacturing_module_meta.displayname':
    'Manufacturing',
  'manufacturing.metadata.manufacturing_module_meta.description':
    'Assemblies, multi-level bills of materials, routing operations, cost and labour rollup, production runs, and production-order stock movement',
  'manufacturing.recipes.manufacturing.assemblies.label': 'Assemblies',
  'manufacturing.recipes.manufacturing.assemblies.summary':
    'Define what you make, what goes into it and the steps to make it.',
  'manufacturing.recipes.manufacturing.assemblies.section.label': 'Make',
  'manufacturing.recipes.manufacturing.assemblies.section.description':
    'Make what you sell from the parts you hold.',
  'manufacturing.recipes.manufacturing.assemblies.nav.assembly.label':
    'Assemblies',
  'manufacturing.recipes.manufacturing.assemblies.nav.assembly.description':
    'The things you make, each built from parts.',
  'manufacturing.recipes.manufacturing.assemblies.nav.assembly.noun':
    'assembly',
  'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.label':
    'Bills of materials',
  'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.description':
    'The list of parts and amounts that go into each assembly.',
  'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.noun':
    'bill of materials',
  'manufacturing.recipes.manufacturing.assemblies.nav.operation.label':
    'Operations',
  'manufacturing.recipes.manufacturing.assemblies.nav.operation.description':
    'The kinds of work done to make something, like cutting.',
  'manufacturing.recipes.manufacturing.assemblies.options.assembly.fields.estimatedlabourminutes.label':
    'Minutes to make one',
  'manufacturing.recipes.manufacturing.assemblies.options.assembly.fields.defaultoperationid.label':
    'Usual operation',
  'manufacturing.recipes.manufacturing.assemblies.options.billofmaterials.fields.productid.label':
    'Assembly',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.bomid.label':
    'Bill of materials',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.componentskuid.label':
    'Part',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.qtyperunit.label':
    'Amount per unit',
  'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.uom.label':
    'Unit of measure',
  'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.bomid.label':
    'Bill of materials',
  'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.operationid.label':
    'Operation',
  'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.sequence.label':
    'Step number',
  'manufacturing.recipes.manufacturing.production.label': 'Production',
  'manufacturing.recipes.manufacturing.production.summary':
    'Plan how many to make, record what came out and see each run through to done.',
  'manufacturing.recipes.manufacturing.production.section.label': 'Make',
  'manufacturing.recipes.manufacturing.production.section.description':
    'Make what you sell from the parts you hold.',
  'manufacturing.recipes.manufacturing.production.nav.productionrun.label':
    'Production runs',
  'manufacturing.recipes.manufacturing.production.nav.productionrun.description':
    'Each batch you plan to make, and how far along it is.',
  'manufacturing.recipes.manufacturing.production.nav.productionrun.noun':
    'production run',
  'manufacturing.recipes.manufacturing.production.options.productionrun.fields.bomid.label':
    'Bill of materials',
  'manufacturing.recipes.manufacturing.production.options.productionrun.fields.targetqty.label':
    'How many to make',
  'manufacturing.recipes.manufacturing.production.options.productionrun.fields.completedqty.label':
    'How many made so far',
  'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.runid.label':
    'Production run',
  'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.qty.label':
    'How many finished',
  'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.completedat.label':
    'Finished on',
});
