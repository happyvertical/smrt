/**
 * Declared recipes for smrt-manufacturing (#4437): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Assembly } from './models/Assembly.js';
import { BillOfMaterials } from './models/BillOfMaterials.js';
import { BomLine } from './models/BomLine.js';
import { Operation } from './models/Operation.js';
import { ProductionRun } from './models/ProductionRun.js';
import { ProductionRunCompletion } from './models/ProductionRunCompletion.js';
import { RoutingStep } from './models/RoutingStep.js';

/** Assemblies: Define what you make, what goes into it and the steps to make it. */
export class AssembliesRecipe extends SmrtRecipe {
  static id = 'manufacturing.assemblies';
  static help = './assemblies.recipe.md';
  static label = 'Assemblies';
  static labelKey = 'manufacturing.recipes.manufacturing.assemblies.label';
  static summary =
    'Define what you make, what goes into it and the steps to make it.';
  static summaryKey = 'manufacturing.recipes.manufacturing.assemblies.summary';
  static synonyms = [
    'bill of materials',
    'bills of materials',
    'bom',
    'recipes',
    'products you make',
    'routing',
  ];
  static section = {
    id: 'make',
    label: 'Make',
    labelKey: 'manufacturing.recipes.manufacturing.assemblies.section.label',
    icon: 'wrench',
    description: 'Make what you sell from the parts you hold.',
    descriptionKey:
      'manufacturing.recipes.manufacturing.assemblies.section.description',
  };
  static models = [Assembly, BillOfMaterials, BomLine, Operation, RoutingStep];
  static nav = [
    {
      label: 'Assemblies',
      labelKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.assembly.label',
      model: Assembly,
      icon: 'package',
      description: 'The things you make, each built from parts.',
      descriptionKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.assembly.description',
      noun: 'assembly',
      nounKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.assembly.noun',
    },
    {
      label: 'Bills of materials',
      labelKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.label',
      model: BillOfMaterials,
      icon: 'fileText',
      description: 'The list of parts and amounts that go into each assembly.',
      descriptionKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.description',
      noun: 'bill of materials',
      nounKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.billofmaterials.noun',
    },
    {
      label: 'Operations',
      labelKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.operation.label',
      model: Operation,
      icon: 'wrench',
      description: 'The kinds of work done to make something, like cutting.',
      descriptionKey:
        'manufacturing.recipes.manufacturing.assemblies.nav.operation.description',
    },
  ];
  static requiresAny = [['products.simple', 'products.clothing']];
  static options = {
    Assembly: {
      fields: {
        name: { order: 1 },
        partReference: { order: 2 },
        description: { order: 3 },
        price: { order: 4 },
        estimatedLabourMinutes: {
          label: 'Minutes to make one',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.assembly.fields.estimatedlabourminutes.label',
          order: 5,
        },
        defaultOperationId: {
          label: 'Usual operation',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.assembly.fields.defaultoperationid.label',
          order: 6,
        },
        tenantId: { visibility: 'hidden' },
        productType: { visibility: 'hidden' },
        category: { visibility: 'advanced' },
        manufacturer: { visibility: 'hidden' },
        model: { visibility: 'hidden' },
        inStock: { visibility: 'hidden', default: true },
        // An assembly is made into stock, so its stock is always counted.
        stockCounted: { visibility: 'hidden', default: true },
        specifications: { visibility: 'hidden' },
        tags: { visibility: 'advanced' },
        defaultSalesTaxCodeId: { visibility: 'hidden' },
        defaultPurchaseTaxCodeId: { visibility: 'hidden' },
      },
    },
    BillOfMaterials: {
      fields: {
        productId: {
          label: 'Assembly',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.billofmaterials.fields.productid.label',
          order: 1,
        },
        version: { order: 2 },
        status: { order: 3 },
        effectiveDate: { order: 4 },
        notes: { order: 5 },
        tenantId: { visibility: 'hidden' },
        currency: { visibility: 'advanced' },
      },
    },
    BomLine: {
      fields: {
        bomId: {
          label: 'Bill of materials',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.bomid.label',
          order: 1,
        },
        componentSkuId: {
          label: 'Part',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.componentskuid.label',
          order: 2,
        },
        qtyPerUnit: {
          label: 'Amount per unit',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.qtyperunit.label',
          order: 3,
        },
        uom: {
          label: 'Unit of measure',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.bomline.fields.uom.label',
          order: 4,
        },
        wastePercent: { visibility: 'advanced' },
        notes: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
      },
    },
    Operation: {
      fields: {
        name: { order: 1 },
        code: { order: 2 },
        category: { order: 3 },
        isActive: { visibility: 'advanced' },
        requiredQualificationId: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
      },
    },
    RoutingStep: {
      fields: {
        bomId: {
          label: 'Bill of materials',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.bomid.label',
          order: 1,
        },
        operationId: {
          label: 'Operation',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.operationid.label',
          order: 2,
        },
        sequence: {
          label: 'Step number',
          labelKey:
            'manufacturing.recipes.manufacturing.assemblies.options.routingstep.fields.sequence.label',
          order: 3,
        },
        estimatedMinutes: { order: 4 },
        notes: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
      },
    },
  } as const;
}

/** Production: Plan how many to make, record what came out and see each run through to done. */
export class ProductionRecipe extends SmrtRecipe {
  static id = 'manufacturing.production';
  static help = './production.recipe.md';
  static label = 'Production';
  static labelKey = 'manufacturing.recipes.manufacturing.production.label';
  static summary =
    'Plan how many to make, record what came out and see each run through to done.';
  static summaryKey = 'manufacturing.recipes.manufacturing.production.summary';
  static synonyms = [
    'production runs',
    'work orders',
    'manufacturing',
    'batches',
    'build orders',
  ];
  static section = {
    id: 'make',
    label: 'Make',
    labelKey: 'manufacturing.recipes.manufacturing.production.section.label',
    icon: 'wrench',
    description: 'Make what you sell from the parts you hold.',
    descriptionKey:
      'manufacturing.recipes.manufacturing.production.section.description',
  };
  static models = [ProductionRun, ProductionRunCompletion];
  static nav = [
    {
      label: 'Production runs',
      labelKey:
        'manufacturing.recipes.manufacturing.production.nav.productionrun.label',
      model: ProductionRun,
      icon: 'layers',
      description: 'Each batch you plan to make, and how far along it is.',
      descriptionKey:
        'manufacturing.recipes.manufacturing.production.nav.productionrun.description',
      noun: 'production run',
      nounKey:
        'manufacturing.recipes.manufacturing.production.nav.productionrun.noun',
    },
  ];
  static requires = ['manufacturing.assemblies'];
  static options = {
    ProductionRun: {
      fields: {
        bomId: {
          label: 'Bill of materials',
          labelKey:
            'manufacturing.recipes.manufacturing.production.options.productionrun.fields.bomid.label',
          order: 1,
        },
        targetQty: {
          label: 'How many to make',
          labelKey:
            'manufacturing.recipes.manufacturing.production.options.productionrun.fields.targetqty.label',
          order: 2,
        },
        completedQty: {
          label: 'How many made so far',
          labelKey:
            'manufacturing.recipes.manufacturing.production.options.productionrun.fields.completedqty.label',
          locked: true,
          order: 3,
        },
        status: { locked: true, order: 4 },
        tenantId: { visibility: 'hidden' },
      },
    },
    ProductionRunCompletion: {
      fields: {
        runId: {
          label: 'Production run',
          labelKey:
            'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.runid.label',
          order: 1,
        },
        qty: {
          label: 'How many finished',
          labelKey:
            'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.qty.label',
          order: 2,
        },
        completedAt: {
          label: 'Finished on',
          labelKey:
            'manufacturing.recipes.manufacturing.production.options.productionruncompletion.fields.completedat.label',
          order: 3,
        },
        tenantId: { visibility: 'hidden' },
      },
    },
  } as const;
}
