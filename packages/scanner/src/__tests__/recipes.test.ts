import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManifestAdapter } from '../manifest-adapter.js';
import { parseSource } from '../oxc-parser.js';
import { RECIPE_SHELL_SLOTS } from '../recipes.js';
import { OxcScanner } from '../scanner.js';

const CORE = '@happyvertical/smrt-core';

const ORDER_MODEL = `
import { SmrtObject, smrt, field } from '${CORE}';
@smrt({ api: { include: ['list', 'get'] } })
export class Order extends SmrtObject {
  status: string = 'draft';
  total: number = 0;
  notes: string = '';
}
`;

const CUSTOMER_MODEL = `
import { SmrtObject, smrt } from '${CORE}';
@smrt()
export class Customer extends SmrtObject {
  name: string = '';
}
`;

describe('SmrtRecipe scanning (#3590)', () => {
  let dir: string;

  function write(rel: string, source: string): void {
    const full = join(dir, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, source);
  }

  async function scan(include = ['src/**/*.ts']) {
    const scanner = new OxcScanner({ cwd: dir, include });
    const { results, resolved } = await scanner.scanAndResolve();
    return { results, resolved };
  }

  function messages(results: { errors: Array<{ message: string }> }) {
    return results.errors.map((error) => error.message);
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'smrt-recipes-'));
    write('src/models/Order.ts', ORDER_MODEL);
    write('src/models/Customer.ts', CUSTOMER_MODEL);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('serializes an emits-only recipe with its original package and phase', async () => {
    write('package.json', JSON.stringify({ name: '@test/orders' }));
    write(
      'src/recipes.ts',
      `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class Publishing extends SmrtRecipe {
  static id = 'orders.publishing';
  static label = 'Publishing';
  static summary = 'Publish an order.';
  static models = [Order];
  static relationships = {
    emits: [{ event: '@test/orders:posted', phase: 'transaction' }],
  } as const;
}`,
    );
    const { results, resolved } = await scan();
    expect(messages(results)).toEqual([]);
    const manifest = new ManifestAdapter().toManifest(resolved, {
      packageName: '@test/orders',
      recipes: results.recipes,
    });
    expect(JSON.parse(JSON.stringify(manifest)).recipes[0]).toMatchObject({
      relationshipPackage: '@test/orders',
      relationships: {
        emits: [{ event: '@test/orders:posted', phase: 'transaction' }],
      },
    });
  });

  it('round-trips literal relationship intent and source package provenance', async () => {
    write('package.json', JSON.stringify({ name: '@test/orders' }));
    write(
      'src/recipes.ts',
      `
import { SmrtRecipe as Recipe } from '${CORE}';
import { Order } from './models/Order.js';
export class Links extends Recipe {
  static id = 'orders.links';
  static label = 'Links';
  static summary = 'Order links.';
  static models = [Order];
  static relationships = {
    offers: [{ id: 'documents', interface: '@test/contracts:documents', version: 1, operations: { read: 'readOrder' } }],
    bindings: [{ id: 'ledger', interface: '@test/contracts:ledger', versions: [1, 2], required: false, operations: ['entry'] }],
    triggers: [{ event: '@test/orders:posted', effect: '@test/contracts:recorded', phase: 'transaction', binding: 'ledger', operation: 'entry', implementation: 'recordEntry' }],
  } as const;
}`,
    );
    const { results, resolved } = await scan();
    expect(messages(results)).toEqual([]);
    const manifest = new ManifestAdapter().toManifest(resolved, {
      packageName: '@test/orders',
      recipes: results.recipes,
    });
    const [recipe] = JSON.parse(JSON.stringify(manifest)).recipes;
    expect(recipe.models).toEqual(['@test/orders:Order']);
    expect(recipe.relationshipPackage).toBe('@test/orders');
    expect(recipe.relationships).toEqual({
      offers: [
        {
          id: 'documents',
          interface: '@test/contracts:documents',
          version: 1,
          operations: { read: 'readOrder' },
        },
      ],
      bindings: [
        {
          id: 'ledger',
          interface: '@test/contracts:ledger',
          versions: [1, 2],
          required: false,
          operations: ['entry'],
        },
      ],
      triggers: [
        {
          event: '@test/orders:posted',
          effect: '@test/contracts:recorded',
          phase: 'transaction',
          binding: 'ledger',
          operation: 'entry',
          implementation: 'recordEntry',
        },
      ],
    });
  });

  it.each([
    [
      'static relationships = { emits: [{ event: "@test/elsewhere:posted", phase: "transaction" }] };',
      /event qualified by the declaring package/,
    ],
    [
      'static relationships = { emits: [{ event: "@test/orders:posted", phase: "maybe" }] };',
      /supported phase/,
    ],
    [
      'static relationships = { emits: [{ event: "@test/orders:posted", phase: "transaction" }, { event: "@test/orders:posted", phase: "after-commit" }] };',
      /repeats a source event/,
    ],
    [
      'static relationships = relationshipConfig;',
      /static relationships.*literal/,
    ],
    [
      'static get relationships() { return {}; }',
      /static relationships.*literal/,
    ],
    [
      'static relationships = { offers: [{ id: "docs", interface: "docs", version: 0, operations: { read: "get" } }] };',
      /qualified interface, positive version/,
    ],
    [
      'static relationships = { triggers: [{ event: "@test/orders:save", effect: "@test/orders:saved", phase: "before", binding: "missing", operation: "entry", implementation: "hook" }] };',
      /supported phase, declared binding operation/,
    ],
  ])('reports invalid relationship declarations (%s)', async (member, error) => {
    write('package.json', JSON.stringify({ name: '@test/orders' }));
    write(
      'src/recipes.ts',
      `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class Links extends SmrtRecipe {
  static id = 'orders.links';
  static label = 'Links';
  static summary = 'Order links.';
  static models = [Order];
  ${member}
}`,
    );
    const { results } = await scan();
    expect(messages(results).join('\n')).toMatch(error);
  });

  it('preserves optional presentation keys through static scan and resolution', async () => {
    write(
      'src/recipes.ts',
      `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class LocalizedRecipe extends SmrtRecipe {
  static id = 'shop.orders';
  static label = 'Orders';
  static labelKey = 'shop.orders.label';
  static summary = 'Orders for customers';
  static summaryKey = 'shop.orders.summary';
  static models = [Order];
  static nav = [{ label: 'Orders', labelKey: 'shop.orders.label', description: 'Open orders', descriptionKey: 'shop.orders.description', model: Order }];
  static group = { id: 'orders', label: 'Orders', labelKey: 'shop.orders.label' };
  static section = { id: 'orders', label: 'Orders', labelKey: 'shop.orders.label' };
  static options = { Order: { fields: { status: { label: 'Status', labelKey: 'shop.status', help: 'Choose', helpKey: 'shop.status_help' } } } };
  static surfaces = [{ kind: 'settings-panel', export: '@shop/orders/svelte#Settings', label: 'Order settings', labelKey: 'shop.settings' }];
}
`,
    );
    const { results } = await scan();
    expect(results.errors).toEqual([]);
    expect(results.recipes[0]).toMatchObject({
      labelKey: 'shop.orders.label',
      summaryKey: 'shop.orders.summary',
      nav: [
        {
          labelKey: 'shop.orders.label',
          descriptionKey: 'shop.orders.description',
        },
      ],
      group: { labelKey: 'shop.orders.label' },
      section: { labelKey: 'shop.orders.label' },
      options: {
        Order: {
          fields: {
            status: { labelKey: 'shop.status', helpKey: 'shop.status_help' },
          },
        },
      },
      surfaces: [{ labelKey: 'shop.settings' }],
    });
  });

  describe('detection', () => {
    it('reads a recipe subclass and resolves class references', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
import { Customer } from './models/Customer.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Take customer orders.';
  static synonyms = ['orders', 'sales orders'];
  static models = [Order];
  static nav = [{ label: 'Sales Orders', model: Order }];
  static requires = ['shop.customers'];
}
export class CustomersRecipe extends SmrtRecipe {
  static id = 'shop.customers';
  static label = 'Customers';
  static summary = 'Know your customers.';
  static models = [Customer];
  static nav = [{ label: 'Customers', model: Customer }];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      // Sorted by id, whatever the file order.
      expect(results.recipes.map((r) => r.id)).toEqual([
        'shop.customers',
        'shop.sales',
      ]);
      const sales = results.recipes[1];
      expect(sales).toEqual({
        id: 'shop.sales',
        className: 'SalesRecipe',
        label: 'Sales',
        summary: 'Take customer orders.',
        synonyms: ['orders', 'sales orders'],
        models: ['Order'],
        nav: [{ label: 'Sales Orders', model: 'Order' }],
        requires: ['shop.customers'],
      });
      // Defaults for omitted optional statics.
      expect(results.recipes[0].synonyms).toEqual([]);
      expect(results.recipes[0].requires).toEqual([]);
    });

    it('recognizes an aliased SmrtRecipe import', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe as Recipe } from '${CORE}';
import { Order } from './models/Order.js';
export class SalesRecipe extends Recipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes.map((r) => r.id)).toEqual(['shop.sales']);
    });

    it('recognizes a namespace import of smrt-core', async () => {
      write(
        'src/recipes.ts',
        `
import * as Core from '${CORE}';
import { Order } from './models/Order.js';
export class SalesRecipe extends Core.SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes).toHaveLength(1);
    });

    it('accepts the browser entry and subpath specifiers of smrt-core', () => {
      const result = parseSource(
        `
import { SmrtRecipe } from '${CORE}/browser';
export class R extends SmrtRecipe {
  static id = 'a.b';
  static label = 'L';
  static summary = 'S';
  static models = [];
}`,
        'r.ts',
      );
      expect(result.recipes?.map((r) => r.className)).toEqual(['R']);
    });

    it('ignores a local class that merely shares the name', () => {
      const result = parseSource(
        `
class SmrtRecipe {}
export class NotARecipe extends SmrtRecipe { static id = 'x.y'; }
`,
        'r.ts',
      );
      expect(result.recipes).toBeUndefined();
      expect(result.errors).toEqual([]);
    });

    it('does not match a package that merely starts with the core name', () => {
      const result = parseSource(
        `
import { SmrtRecipe } from '@happyvertical/smrt-core-utils';
export class NotOurs extends SmrtRecipe { static id = 'x.y'; }
`,
        'r.ts',
      );
      expect(result.recipes).toBeUndefined();
      expect(result.errors).toEqual([]);
    });

    it('reports a recipe extending another recipe instead of dropping it', () => {
      const result = parseSource(
        `
import { SmrtRecipe } from '${CORE}';
export class Base extends SmrtRecipe {
  static id = 'a.b'; static label = 'L'; static summary = 'S'; static models = [];
}
export class Child extends Base { static id = 'a.c'; }
`,
        'r.ts',
      );
      expect(result.errors.map((e) => e.message).join('\n')).toMatch(
        /Recipe Child: extends the recipe Base; a recipe must extend SmrtRecipe directly/,
      );
    });

    it('reports a recipe declared as a class expression or in a block', () => {
      const result = parseSource(
        `
import { SmrtRecipe } from '${CORE}';
export const A = class extends SmrtRecipe { static id = 'a.b'; };
function make() { class B extends SmrtRecipe { static id = 'a.c'; } return B; }
`,
        'r.ts',
      );
      expect(
        result.errors.filter((e) =>
          /class expression or inside a block/.test(e.message),
        ),
      ).toHaveLength(2);
    });

    it('ignores a SmrtRecipe imported from another package', () => {
      const result = parseSource(
        `
import { SmrtRecipe } from 'some-other-lib';
export class NotOurs extends SmrtRecipe { static id = 'x.y'; }
`,
        'r.ts',
      );
      expect(result.recipes).toBeUndefined();
    });

    it('does not turn a recipe into a model object', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const { resolved } = await scan();
      expect(resolved.map((c) => c.className).sort()).toEqual([
        'Customer',
        'Order',
      ]);
    });

    it('finds a recipe outside a narrowed class glob', async () => {
      write(
        'src/recipes/sales.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from '../models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const { results } = await scan(['src/models/**/*.ts']);
      expect(results.errors).toEqual([]);
      expect(results.recipes.map((r) => r.id)).toEqual(['shop.sales']);
    });

    it('finds an outside-glob recipe even with agentSurface disabled', async () => {
      write(
        'src/recipes/sales.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from '../models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const scanner = new OxcScanner({
        cwd: dir,
        include: ['src/models/**/*.ts'],
        agentSurface: false,
      });
      const { results } = await scanner.scanAndResolve();
      expect(results.errors).toEqual([]);
      expect(results.recipes.map((r) => r.id)).toEqual(['shop.sales']);
    });

    it('reports a recipe that cannot be read, never drops it', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
const label = 'Sales';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = label;
  static models = [];
}
`,
      );
      const { results } = await scan();
      const text = messages(results).join('\n');
      expect(text).toMatch(/static label must be a string literal/);
      expect(text).toMatch(/must declare a readable `static summary`/);
    });
  });

  describe('class-reference resolution', () => {
    it('follows an aliased model import to the class it names', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order as SalesOrder } from './models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [SalesOrder];
  static nav = [{ label: 'Orders', model: SalesOrder }];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].models).toEqual(['Order']);
      expect(results.recipes[0].nav[0].model).toBe('Order');
    });

    it('resolves through a barrel re-export by class name', async () => {
      write(
        'src/models/index.ts',
        `export { Order } from './Order.js';\nexport { Customer } from './Customer.js';\n`,
      );
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/index.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].models).toEqual(['Order']);
    });

    it('resolves a namespace import member', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import * as Models from './models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Models.Order];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].models).toEqual(['Order']);
    });

    it('resolves a model declared in the recipe file', async () => {
      write(
        'src/both.ts',
        `
import { SmrtObject, smrt, SmrtRecipe } from '${CORE}';
@smrt()
export class Widget extends SmrtObject { name: string = ''; }
export class WidgetRecipe extends SmrtRecipe {
  static id = 'shop.widgets';
  static label = 'Widgets';
  static summary = 'Widgets.';
  static models = [Widget];
}
`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].models).toEqual(['Widget']);
    });

    it('rejects a string where a class reference is required', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = ['@shop/pkg:Order'];
}
`,
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(/must be a class reference/);
    });

    it('rejects a model imported from another package', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from '@happyvertical/smrt-commerce';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Order];
}
`,
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(
        /another package; a recipe's models must belong to its own package/,
      );
    });

    it('rejects a class that was never scanned', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Ghost } from './models/Ghost.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Ghost];
}
`,
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(
        /`Ghost` does not resolve to a model class scanned in this package/,
      );
    });

    it('rejects an identifier that is neither imported nor declared', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Orders.';
  static models = [Nowhere];
}
`,
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(
        /neither imported nor declared in this file/,
      );
    });
  });

  describe('validation', () => {
    const header = `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
import { Customer } from './models/Customer.js';
`;

    async function errorsFor(body: string): Promise<string> {
      write('src/recipes.ts', `${header}\n${body}`);
      const { results } = await scan();
      return messages(results).join('\n');
    }

    it('rejects duplicate ids', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.dup'; static label = 'A'; static summary = 'a';
  static models = [Order];
}
export class B extends SmrtRecipe {
  static id = 'shop.dup'; static label = 'B'; static summary = 'b';
  static models = [Customer];
}`);
      expect(text).toMatch(/id `shop.dup` is already declared by/);
    });

    it('accepts a hyphenated package prefix and rejects a stray hyphen', async () => {
      const ok = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'human-resources.people'; static label = 'A'; static summary = 'a';
  static models = [Order];
}`);
      expect(ok).not.toMatch(/must be dotted lowercase segments/);
      for (const id of [
        '-hr.people',
        'human--resources.people',
        'hr-.people',
      ]) {
        const bad = await errorsFor(`
export class A extends SmrtRecipe {
  static id = '${id}'; static label = 'A'; static summary = 'a';
  static models = [Order];
}`);
        expect(bad).toMatch(/must be dotted lowercase segments/);
      }
    });

    it('rejects a malformed id', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'Sales'; static label = 'A'; static summary = 'a';
  static models = [Order];
}`);
      expect(text).toMatch(/must be dotted lowercase segments/);
    });

    it('rejects a nav model that is not listed in models', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static nav = [{ label: 'Customers', model: Customer }];
}`);
      expect(text).toMatch(/`Customer`, which is not listed in models/);
    });

    it('rejects an empty models list and duplicate models', async () => {
      const empty = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [];
}`);
      expect(empty).toMatch(/models must list at least one model/);
      const dup = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order, Order];
}`);
      expect(dup).toMatch(/lists `Order` more than once/);
    });

    it('emits the lists a recipe keeps and rejects a duplicate or one it cannot resolve', async () => {
      // A stock recipe keeps the order list another recipe of the package
      // brought: it need not be one of its own models.
      write(
        'src/recipes.ts',
        `${header}
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
}
export class B extends SmrtRecipe {
  static id = 'shop.b'; static label = 'B'; static summary = 'b';
  static models = [Customer];
  static keeps = [Order];
  static requires = ['shop.a'];
}`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      const byId = new Map(results.recipes.map((r) => [r.id, r]));
      expect(byId.get('shop.b')?.keeps).toEqual(['Order']);
      expect(byId.get('shop.a')).not.toHaveProperty('keeps');

      const dup = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static keeps = [Customer, Customer];
}`);
      expect(dup).toMatch(/keeps lists `Customer` more than once/);
      const unknown = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static keeps = [Nothing];
}`);
      expect(unknown).toMatch(/static keeps entry/);
      const foreign = await errorsFor(`
import { Order as ForeignOrder } from '@acme/other';
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static keeps = [ForeignOrder];
}`);
      expect(foreign).toMatch(/static keeps entry .*another package/);
      // A collection resolves as a class but is no list a host can match.
      write(
        'src/models/Orders.ts',
        `import { SmrtCollection } from '${CORE}';
import { Order } from './Order.js';
export class OrderCollection extends SmrtCollection<Order> {
  static readonly _itemClass = Order;
}
// A collection whose base is another package's: the chain stops there.
import { SmrtReportCollection } from '@acme/reports';
export class OrderReportCollection extends SmrtReportCollection<Order> {}`,
      );
      write(
        'src/recipes.ts',
        `${header}import { OrderCollection } from './models/Orders.js';
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static keeps = [OrderCollection];
}`,
      );
      const collection = messages((await scan()).results).join('\n');
      expect(collection).toMatch(
        /keeps entry `OrderCollection` is a collection; name its model/,
      );
      write(
        'src/recipes.ts',
        `${header}import { OrderReportCollection } from './models/Orders.js';
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static keeps = [OrderReportCollection];
}`,
      );
      expect(messages((await scan()).results).join('\n')).toMatch(
        /keeps entry `OrderReportCollection` is a collection/,
      );
    });

    it.each([
      [
        'static get keeps() { return [Order]; }',
        'initialized with a literal declaration',
      ],
      ['static keeps = [Order]; static keeps = [];', 'declared only once'],
      ['static keeps = [Order].slice();', 'an array literal'],
    ])('rejects unsafe kept-model declarations (%s)', async (declaration, problem) => {
      const errors = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  ${declaration}
}`);
      expect(errors).toContain(`static keeps must be ${problem}`);
    });

    it('rejects bad requires: format, self, duplicate, cycle', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static requires = ['Bad Id', 'shop.a', 'shop.b', 'shop.b'];
}
export class B extends SmrtRecipe {
  static id = 'shop.b'; static label = 'B'; static summary = 'b';
  static models = [Customer];
  static requires = ['shop.a'];
}`);
      expect(text).toMatch(/requires `Bad Id` is not a recipe id/);
      expect(text).toMatch(/cannot require itself/);
      expect(text).toMatch(/requires lists `shop.b` more than once/);
      expect(text).toMatch(/requires cycle shop\.(a|b) -> shop\.(a|b)/);
    });

    it('accepts requires that name recipes in other packages', async () => {
      write(
        'src/recipes.ts',
        `${header}
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static requires = ['elsewhere.customers'];
}`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].requires).toEqual(['elsewhere.customers']);
    });

    it('reads group, section, requiresAny and the richer nav entries', async () => {
      write(
        'src/recipes.ts',
        `${header}
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order, Customer];
  static group = { id: 'billing', label: 'Billing', summary: 'Bill people.' };
  static section = { id: 'sales', label: 'Sales', icon: 'shoppingBag', description: 'Everything you sell.' };
  static requiresAny = [['shop.x', 'shop.y']];
  static nav = [
    { label: 'Orders', model: Order, icon: 'receipt', description: 'What was ordered.', noun: 'order' },
    { label: 'Open orders', model: Order, key: 'open', filter: { field: 'status', value: 'open' } },
  ];
}`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      const recipe = results.recipes[0];
      expect(recipe.group).toEqual({
        id: 'billing',
        label: 'Billing',
        summary: 'Bill people.',
      });
      expect(recipe.section?.icon).toBe('shoppingBag');
      expect(recipe.requiresAny).toEqual([['shop.x', 'shop.y']]);
      expect(recipe.nav[0]).toEqual({
        label: 'Orders',
        model: 'Order',
        icon: 'receipt',
        description: 'What was ordered.',
        noun: 'order',
      });
      expect(recipe.nav[1]).toEqual({
        label: 'Open orders',
        model: 'Order',
        key: 'open',
        filter: { field: 'status', value: 'open' },
      });
    });

    it('omits group, section and requiresAny when not declared', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
}`);
      expect(text).toBe('');
    });

    it('rejects bad group, section and requiresAny shapes', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static group = { id: 'Bad Id', label: 'X' };
  static section = { id: 'sales', label: 'S', colour: 'red' };
  static requiresAny = [[], ['Nope']];
}`);
      expect(text).toMatch(/group\.id `Bad Id`/);
      expect(text).toMatch(/section accepts only .* not `colour`/);
      expect(text).toMatch(/requiresAny must be a non-empty list/);
    });

    it('emits a nav badge and rejects a malformed one', async () => {
      const recipe = (badge: string) => `
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static nav = [{ label: 'One', model: Order, badge: ${badge} }];
}`;
      write(
        'src/recipes.ts',
        `import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
${recipe("{ count: 'shop.orders.open', label: 'Open', labelKey: 'shop.open' }")}`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].nav[0].badge).toEqual({
        count: 'shop.orders.open',
        label: 'Open',
        labelKey: 'shop.open',
      });
      for (const [badge, message] of [
        ["'shop.orders.open'", /badge must be an object/],
        ["{ count: 'Open', label: 'x' }", /badge\.count must be a dotted/],
        ["{ count: 'shop.open' }", /badge\.label must be a non-empty/],
        [
          "{ count: 'shop.open', label: 'x', query: 'select' }",
          /badge accepts only .* not `query`/,
        ],
      ] as const) {
        expect(await errorsFor(recipe(badge))).toMatch(message);
      }
    });

    it('rejects a filter without a key, a repeated view, and unknown nav keys', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static nav = [
    { label: 'One', model: Order },
    { label: 'Two', model: Order, filter: { field: 'status', value: 'x' } },
  ];
}`);
      expect(text).toMatch(/a filter needs a key/);
      const unknown = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static nav = [{ label: 'Three', model: Order, colour: 'red' }];
}`);
      expect(unknown).toMatch(/accept only .*not `colour`/);
      const dup = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static nav = [
    { label: 'One', model: Order },
    { label: 'Two', model: Order },
  ];
}`);
      expect(dup).toMatch(/repeats the view of Order/);
    });

    it('accepts options that refine declared fields', async () => {
      write(
        'src/recipes.ts',
        `${header}
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static options = {
    Order: {
      fields: {
        status: { default: 'draft', locked: true, label: 'State', help: 'h', order: 1 },
        notes: { visibility: 'hidden' },
      },
      exposure: { api: false, mcp: { exclude: ['delete'] } },
    },
  };
}`,
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].options).toEqual({
        Order: {
          fields: {
            status: {
              default: 'draft',
              locked: true,
              label: 'State',
              help: 'h',
              order: 1,
            },
            notes: { visibility: 'hidden' },
          },
          exposure: { api: false, mcp: { exclude: ['delete'] } },
        },
      });
    });

    it('rejects options for a model the recipe does not list', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static options = { Customer: { fields: { name: { locked: true } } } };
}`);
      expect(text).toMatch(
        /options.Customer does not name one of the recipe's models/,
      );
    });

    it('rejects options that would widen exposure', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static options = { Order: { exposure: { api: true, mcp: { include: ['list'] }, cli: 'yes' } } };
}`);
      expect(text.match(/never widen it/g)).toHaveLength(3);
    });

    it('rejects exclude entries that name no operation, and an empty exclude', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static options = { Order: { exposure: { api: { exclude: ['delte'] }, mcp: { exclude: [] } } } };
}`);
      expect(text.match(/never widen it/g)).toHaveLength(2);
      expect(text).toMatch(/exposure\.api may only be/);
      expect(text).toMatch(/exposure\.mcp may only be/);
    });

    it('accepts excluding an inherited public method, rejects private ones', async () => {
      write(
        'src/models/Child.ts',
        `
import { SmrtObject, smrt } from '${CORE}';
@smrt()
export class Base extends SmrtObject {
  name: string = '';
  archive() {}
}
@smrt()
export class Child extends Base {
  private secret() {}
  static make() {}
}
`,
      );
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Child } from './models/Child.js';
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Child];
  static options = { Child: { exposure: { mcp: { exclude: ['archive'] } } } };
}
export class B extends SmrtRecipe {
  static id = 'shop.b'; static label = 'B'; static summary = 'b';
  static models = [Child];
  static options = { Child: { exposure: { mcp: { exclude: ['secret'] }, cli: { exclude: ['make'] } } } };
}
`,
      );
      const { results } = await scan();
      expect(
        results.errors.filter((e) => /may only be/.test(e.message)),
      ).toHaveLength(2);
      expect(results.recipes.find((r) => r.id === 'shop.a')?.options).toEqual({
        Child: { exposure: { mcp: { exclude: ['archive'] } } },
      });
    });

    it('rejects unknown option keys and bad hint values', async () => {
      const text = await errorsFor(`
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static options = {
    Order: {
      type: 'x',
      fields: {
        status: { visibility: 'secret', locked: 'yes', required: 1, order: 'first', colour: 'red', label: 3 },
      },
    },
  };
}`);
      expect(text).toMatch(/options.Order.type is not a model option/);
      expect(text).toMatch(/visibility must be one of basic, advanced, hidden/);
      expect(text).toMatch(/locked must be a boolean/);
      expect(text).toMatch(/required must be a boolean/);
      expect(text).toMatch(/order must be a finite number/);
      expect(text).toMatch(/colour is not a field option/);
      expect(text).toMatch(/label must be a string/);
    });

    it('rejects options that cannot be read statically', async () => {
      const text = await errorsFor(`
const DEFAULT = 'draft';
export class A extends SmrtRecipe {
  static id = 'shop.a'; static label = 'A'; static summary = 'a';
  static models = [Order];
  static options = { Order: { fields: { status: { default: DEFAULT } } } };
}`);
      expect(text).toMatch(/must be a literal value/);
    });
  });

  describe('manifest emission', () => {
    it('qualifies models with the package name and emits the shape', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Take customer orders.';
  static synonyms = ['orders'];
  static models = [Order];
  static keeps = [Order];
  static nav = [{ label: 'Sales Orders', model: Order }];
  static requires = ['shop.customers'];
  static options = { Order: { fields: { status: { locked: true } } } };
}
`,
      );
      const { results, resolved } = await scan();
      const manifest = new ManifestAdapter().toManifest(resolved, {
        packageName: '@shop/pkg',
        typeAliases: results.typeAliases,
        recipes: results.recipes,
      });
      expect(manifest.recipes).toEqual([
        {
          id: 'shop.sales',
          className: 'SalesRecipe',
          label: 'Sales',
          summary: 'Take customer orders.',
          synonyms: ['orders'],
          models: ['@shop/pkg:Order'],
          keeps: ['@shop/pkg:Order'],
          nav: [{ label: 'Sales Orders', model: '@shop/pkg:Order' }],
          requires: ['shop.customers'],
          options: {
            '@shop/pkg:Order': { fields: { status: { locked: true } } },
          },
        },
      ]);
      expect(Object.keys(manifest.objects)).toContain('@shop/pkg:Order');
    });

    it('emits no recipes key for a package that declares none', async () => {
      const { results, resolved } = await scan();
      const manifest = new ManifestAdapter().toManifest(resolved, {
        packageName: '@shop/pkg',
        recipes: results.recipes,
      });
      expect('recipes' in manifest).toBe(false);
    });

    it('does not duplicate errors when resolve() runs twice', async () => {
      write(
        'src/recipes.ts',
        `
import { SmrtRecipe } from '${CORE}';
export class A extends SmrtRecipe {
  static id = 'bad'; static label = 'A'; static summary = 'a';
  static models = [];
}`,
      );
      const scanner = new OxcScanner({ cwd: dir, include: ['src/**/*.ts'] });
      await scanner.scan();
      scanner.resolve();
      const first = scanner.resolve();
      expect(first).toBeDefined();
      const results = (
        scanner as unknown as { scanResults: { errors: unknown[] } }
      ).scanResults;
      expect(results.errors).toHaveLength(2);
    });
  });

  describe('help (#3591)', () => {
    const RECIPE = (help: string) => `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Take customer orders.';
  static models = [Order];
  static help = ${JSON.stringify(help)};
}
`;

    it('reads the help file beside the recipe and derives fieldRefs', async () => {
      write(
        'src/sales.recipe.md',
        '## Overview\n\nSet **{field:status}** and {field:Order.total}.\n',
      );
      write('src/recipes.ts', RECIPE('./sales.recipe.md'));
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0]?.help).toEqual({
        markdown:
          '## Overview\n\nSet **{field:status}** and {field:Order.total}.\n',
        fieldRefs: ['Order.total', 'status'],
      });
    });

    it('resolves the path relative to the recipe file, not the package root', async () => {
      write('src/nested/help/sales.recipe.md', 'Hello {field:notes}.');
      write(
        'src/nested/recipes.ts',
        RECIPE('./help/sales.recipe.md').replace(
          './models/Order.js',
          '../models/Order.js',
        ),
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0]?.help?.fieldRefs).toEqual(['notes']);
    });

    it('normalizes CRLF so the artifact is platform independent', async () => {
      write('src/sales.recipe.md', 'A\r\n\r\nB {field:notes}\r\n');
      write('src/recipes.ts', RECIPE('./sales.recipe.md'));
      const { results } = await scan();
      expect(results.recipes[0]?.help?.markdown).toBe('A\n\nB {field:notes}\n');
    });

    it('emits no help key when the recipe declares none', async () => {
      write(
        'src/recipes.ts',
        RECIPE('./x.md').replace(/ {2}static help.*\n/, ''),
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect('help' in (results.recipes[0] as object)).toBe(false);
    });

    it('fails the build on a missing help file', async () => {
      write('src/recipes.ts', RECIPE('./missing.recipe.md'));
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(
        /Recipe SalesRecipe: static help file `\.\/missing\.recipe\.md` cannot be read/,
      );
    });

    it('fails the build on an empty help file', async () => {
      write('src/sales.recipe.md', '  \n');
      write('src/recipes.ts', RECIPE('./sales.recipe.md'));
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(/is empty/);
    });

    it.each([
      ['an absolute path', '/etc/hosts.md'],
      ['a path that climbs out', '../outside.recipe.md'],
      ['a non-Markdown file', './sales.txt'],
    ])('rejects %s', async (_label, path) => {
      write('src/recipes.ts', RECIPE(path));
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(
        /static help must be a relative path to a \.md file/,
      );
    });

    it('requires static help to be a string literal', async () => {
      write(
        'src/recipes.ts',
        RECIPE('x').replace(/static help = .*;/, 'static help = HELP_PATH;'),
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toMatch(
        /static help must be a string literal/,
      );
    });

    it('qualifies nothing in help and carries it through the adapter', async () => {
      write('src/sales.recipe.md', 'Set {field:status}.');
      write('src/recipes.ts', RECIPE('./sales.recipe.md'));
      const { results, resolved } = await scan();
      const manifest = new ManifestAdapter().toManifest(resolved, {
        packageName: '@shop/pkg',
        recipes: results.recipes,
      });
      expect(manifest.recipes?.[0]?.help).toEqual({
        markdown: 'Set {field:status}.',
        fieldRefs: ['status'],
      });
    });
  });

  describe('surfaces, providers, runtime, demoSeed (#3708)', () => {
    const RECIPE = (statics: string) => `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class SalesRecipe extends SmrtRecipe {
  static id = 'shop.sales';
  static label = 'Sales';
  static summary = 'Take customer orders.';
  static models = [Order];
${statics}
}
`;

    async function errorsFor(statics: string) {
      write('src/recipes.ts', RECIPE(statics));
      const { results } = await scan();
      return messages(results);
    }

    it("emits a provider's browserOptions (#3709)", async () => {
      write(
        'src/recipes.ts',
        RECIPE(`
  static providers = [
    { id: 'llm', kind: 'llm', options: ['openai', 'webllm'], required: true, secrets: ['OPENAI_API_KEY'], browserOptions: ['webllm'] },
  ];
`),
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].providers).toEqual([
        {
          id: 'llm',
          kind: 'llm',
          options: ['openai', 'webllm'],
          required: true,
          secrets: ['OPENAI_API_KEY'],
          browserOptions: ['webllm'],
        },
      ]);
    });

    it('emits every declaration and nothing when none is declared', async () => {
      write(
        'src/recipes.ts',
        RECIPE(`
  static runtime = 'both';
  static surfaces = [
    { kind: 'shell-widget', slot: 'header.end', export: '@acme/chat/svelte#DockToggle', label: 'Assistant', icon: 'sparkles' },
    { kind: 'route', path: '/orders/board', export: '@acme/shop/svelte#Board', label: 'Board' },
    { kind: 'settings-panel', export: '@acme/shop/svelte#Settings', label: 'Shop settings' },
    { kind: 'record-panel', model: 'Order', export: '@acme/shop/svelte#Lines', label: 'Lines' },
    { kind: 'playground', export: '@acme/shop/svelte#Play' },
  ];
  static providers = [
    { id: 'mail', kind: 'email', options: ['imap', 'smtp'], required: false, secrets: ['SMTP_PASSWORD'] },
  ];
  static demoSeed = { export: '@acme/shop/fixtures#demoOrders' };
  static operationSurface = '@acme/shop/server#shopOperations';
`),
      );
      const { results } = await scan();
      expect(results.errors).toEqual([]);
      const recipe = results.recipes[0];
      expect(recipe.runtime).toBe('both');
      expect(recipe.operationSurface).toBe('@acme/shop/server#shopOperations');
      expect(recipe.surfaces).toEqual([
        {
          kind: 'shell-widget',
          slot: 'header.end',
          export: '@acme/chat/svelte#DockToggle',
          label: 'Assistant',
          icon: 'sparkles',
        },
        {
          kind: 'route',
          path: '/orders/board',
          export: '@acme/shop/svelte#Board',
          label: 'Board',
        },
        {
          kind: 'settings-panel',
          export: '@acme/shop/svelte#Settings',
          label: 'Shop settings',
        },
        {
          kind: 'record-panel',
          model: 'Order',
          export: '@acme/shop/svelte#Lines',
          label: 'Lines',
        },
        { kind: 'playground', export: '@acme/shop/svelte#Play' },
      ]);
      expect(recipe.providers).toEqual([
        {
          id: 'mail',
          kind: 'email',
          options: ['imap', 'smtp'],
          required: false,
          secrets: ['SMTP_PASSWORD'],
        },
      ]);
      expect(recipe.demoSeed).toEqual({
        export: '@acme/shop/fixtures#demoOrders',
      });

      write('src/recipes.ts', RECIPE(''));
      const bare = (await scan()).results.recipes[0];
      for (const key of [
        'surfaces',
        'providers',
        'runtime',
        'demoSeed',
        'operationSurface',
      ]) {
        expect(key in bare).toBe(false);
      }
    });

    describe('an operationSurface of the package itself', () => {
      const withFactory = (source: string) => {
        write('package.json', JSON.stringify({ name: '@acme/shop' }));
        write('src/server.ts', source);
        write(
          'src/recipes.ts',
          RECIPE(`
  static operationSurface = '@acme/shop/server#shopOperations';
`),
        );
      };

      it.each([
        [
          'a function of the host',
          'export const shopOperations = (host: unknown) => ({ host });',
        ],
        ['a function of nothing', 'export function shopOperations() {}'],
        [
          'a value typed as the factory',
          `import type { RecipeSurfaceFactory } from '${CORE}/operation-surface';
const build = (id: string): RecipeSurfaceFactory => () => ({ id }) as never;
export const shopOperations: RecipeSurfaceFactory = build('shop');`,
        ],
      ])('accepts %s', async (_name, source) => {
        withFactory(source);
        const { results } = await scan();
        expect(results.errors).toEqual([]);
        expect(results.recipes[0].operationSurface).toBe(
          '@acme/shop/server#shopOperations',
        );
      });

      it.each([
        [
          'a second parameter',
          'export const shopOperations = (host: unknown, loadSettings: unknown) => ({ host, loadSettings });',
          'shopOperations takes 2 parameters',
        ],
        [
          'a function declaration with a second parameter',
          'export function shopOperations(recipeId: string, host: unknown) { return { recipeId, host }; }',
          'shopOperations takes 2 parameters',
        ],
        [
          'a rest parameter',
          'export const shopOperations = (...parts: unknown[]) => parts;',
          'shopOperations takes a rest parameter',
        ],
        [
          'a built value with no declared type',
          `const build = (id: string) => (host: unknown, other: unknown) => ({ id, host, other });
export const shopOperations = build('shop');`,
          'is not written as a function, so declare its type',
        ],
        [
          'an export nobody declares',
          'export const somethingElse = () => ({});',
          'no source file of @acme/shop declares',
        ],
      ])('refuses %s', async (_name, source, expected) => {
        withFactory(source);
        const { results } = await scan();
        expect(messages(results).join('\n')).toContain(expected);
        expect(messages(results).join('\n')).toContain(
          'static.operationSurface `@acme/shop/server#shopOperations`',
        );
      });

      it("leaves another package's export to that package's build", async () => {
        write('package.json', JSON.stringify({ name: '@acme/other' }));
        write(
          'src/recipes.ts',
          RECIPE(`
  static operationSurface = '@acme/shop/server#shopOperations';
`),
        );
        const { results } = await scan();
        expect(results.errors).toEqual([]);
      });
    });

    it('emits them into manifest.json', async () => {
      write(
        'src/recipes.ts',
        RECIPE(`
  static runtime = 'browser';
  static demoSeed = { data: { orders: [{ status: 'draft' }] } };
`),
      );
      const { results, resolved } = await scan();
      expect(results.errors).toEqual([]);
      const manifest = new ManifestAdapter().toManifest(resolved, {
        packageName: '@shop/pkg',
        recipes: results.recipes,
      });
      const recipe = manifest.recipes?.[0];
      expect(recipe?.runtime).toBe('browser');
      expect(recipe?.demoSeed).toEqual({
        data: { orders: [{ status: 'draft' }] },
      });
    });

    it.each([
      [
        'unknown slot',
        `static surfaces = [{ kind: 'shell-widget', slot: 'header.nowhere', export: 'a/b#C', label: 'X' }];`,
        'is not a shell slot',
      ],
      [
        'unknown kind',
        `static surfaces = [{ kind: 'modal', export: 'a/b#C', label: 'X' }];`,
        'kind must be one of',
      ],
      [
        'relative export',
        `static surfaces = [{ kind: 'settings-panel', export: './X.svelte#C', label: 'X' }];`,
        'not a relative path',
      ],
      [
        'panel without a model',
        `static surfaces = [{ kind: 'record-panel', export: 'a/b#C', label: 'X' }];`,
        'model must be a non-empty string',
      ],
      [
        'export without name',
        `static surfaces = [{ kind: 'settings-panel', export: '@a/b/svelte', label: 'X' }];`,
        'must be `<package specifier>#<ExportName>`',
      ],
      [
        'extra key',
        `static surfaces = [{ kind: 'route', path: '/x', export: 'a/b#C', label: 'X', slot: 'header.end' }];`,
        'does not accept `slot`',
      ],
      [
        'bad route path',
        `static surfaces = [{ kind: 'route', path: 'x?y', export: 'a/b#C', label: 'X' }];`,
        'path must start with `/`',
      ],
      [
        'protocol-relative route',
        `static surfaces = [{ kind: 'route', path: '//evil.example', export: 'a/b#C', label: 'X' }];`,
        'path must start with `/`',
      ],
      [
        'encoded traversal route',
        `static surfaces = [{ kind: 'route', path: '/%2e%2e/admin', export: 'a/b#C', label: 'X' }];`,
        'encoded separators',
      ],
      [
        'dot segment export',
        `static surfaces = [{ kind: 'settings-panel', export: 'a/./b#C', label: 'X' }];`,
        'not a relative path',
      ],
      [
        'duplicate route path',
        `static surfaces = [{ kind: 'route', path: '/x', export: 'a/b#C', label: 'X' }, { kind: 'route', path: '/x', export: 'a/b#D', label: 'Y' }];`,
        'repeats an earlier surface',
      ],
      [
        'missing label',
        `static surfaces = [{ kind: 'route', path: '/x', export: 'a/b#C' }];`,
        'label must be a non-empty string',
      ],
      ['empty surfaces', `static surfaces = [];`, 'non-empty array'],
      [
        'provider without required',
        `static providers = [{ id: 'm', kind: 'email', options: ['smtp'] }];`,
        'required must be written',
      ],
      [
        'provider empty options',
        `static providers = [{ id: 'm', kind: 'email', options: [], required: true }];`,
        'options must be a non-empty list',
      ],
      [
        'provider lowercase secret',
        `static providers = [{ id: 'm', kind: 'email', options: ['smtp'], required: true, secrets: ['smtp_password'] }];`,
        'UPPER_SNAKE',
      ],
      [
        'duplicate provider id',
        `static providers = [{ id: 'm', kind: 'email', options: ['smtp'], required: true }, { id: 'm', kind: 'oauth', options: ['github'], required: false }];`,
        'declared more than once',
      ],
      [
        'browserOptions outside options',
        `static providers = [{ id: 'm', kind: 'llm', options: ['openai'], required: true, browserOptions: ['webllm'] }];`,
        'browserOptions must be a non-empty list',
      ],
      [
        'empty browserOptions',
        `static providers = [{ id: 'm', kind: 'llm', options: ['openai'], required: true, browserOptions: [] }];`,
        'browserOptions must be a non-empty list',
      ],
      [
        'duplicate browserOptions',
        `static providers = [{ id: 'm', kind: 'llm', options: ['webllm'], required: true, browserOptions: ['webllm', 'webllm'] }];`,
        'browserOptions must be a non-empty list',
      ],
      ['bad runtime', `static runtime = 'edge';`, 'runtime must be one of'],
      [
        'demoSeed with both keys',
        `static demoSeed = { export: 'a/b#c', data: {} };`,
        'exactly one of',
      ],
      [
        'non-finite demoSeed number',
        `static demoSeed = { data: { n: 1e999 } };`,
        'non-finite numbers',
      ],
      [
        'a relative operationSurface',
        `static operationSurface = './server#shopOperations';`,
        'static.operationSurface `./server#shopOperations` must be',
      ],
      [
        'an operationSurface that is not a string',
        `static operationSurface = { export: 'a/b#c' };`,
        'static.operationSurface must be a string',
      ],
      [
        'oversized inline demoSeed',
        `static demoSeed = { data: { text: '${'x'.repeat(9000)}' } };`,
        'inline seeds are limited',
      ],
    ])('rejects %s', async (_name, statics, expected) => {
      const errors = await errorsFor(statics);
      expect(errors.join('\n')).toContain(expected);
    });

    it('rejects a computed (non-literal) declaration instead of dropping it', async () => {
      const errors = await errorsFor(
        `static surfaces = [{ kind: 'route', path: PATH, export: 'a/b#C', label: 'X' }];`,
      );
      expect(errors.length).toBeGreaterThan(0);
    });
  });

  describe("exposure 'ui-only' (#4440)", () => {
    const CLOSED_MODEL = `
import { SmrtObject, smrt } from '${CORE}';
@smrt({ api: { include: [] }, mcp: { include: [] }, cli: false })
export class Payroll extends SmrtObject {
  name: string = '';
}
`;
    const RECIPE = (statics: string, model = 'Payroll') => `
import { SmrtRecipe } from '${CORE}';
import { ${model} } from './models/${model}.js';
export class StaffRecipe extends SmrtRecipe {
  static id = 'shop.staff';
  static label = 'Staff';
  static summary = 'Keep staff records.';
  static models = [${model}];
${statics}
}
`;

    it('is emitted when every model is closed to api, mcp and cli', async () => {
      write('src/models/Payroll.ts', CLOSED_MODEL);
      write(
        'src/recipes.ts',
        RECIPE(`  static exposure = 'ui-only' as const;`),
      );
      const { results, resolved } = await scan();
      expect(results.errors).toEqual([]);
      expect(results.recipes[0].exposure).toBe('ui-only');
      const manifest = new ManifestAdapter().toManifest(resolved, {
        packageName: '@shop/pkg',
        recipes: results.recipes,
      });
      expect(manifest.recipes?.[0].exposure).toBe('ui-only');
    });

    it('is omitted when not declared', async () => {
      write('src/models/Payroll.ts', CLOSED_MODEL);
      write('src/recipes.ts', RECIPE(''));
      const { results } = await scan();
      expect('exposure' in results.recipes[0]).toBe(false);
    });

    it('is rejected on a recipe with an exposed model', async () => {
      write('src/models/Order.ts', ORDER_MODEL);
      write(
        'src/recipes.ts',
        RECIPE(`  static exposure = 'ui-only' as const;`, 'Order'),
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toContain(
        "exposure 'ui-only' needs every model closed",
      );
      expect(results.recipes[0]?.exposure).toBeUndefined();
    });

    it('is rejected when a model leaves one transport open', async () => {
      write(
        'src/models/Payroll.ts',
        CLOSED_MODEL.replace('cli: false', 'cli: { include: ["list"] }'),
      );
      write(
        'src/recipes.ts',
        RECIPE(`  static exposure = 'ui-only' as const;`),
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toContain('Payroll is exposed');
    });

    it('is rejected on a model with no explicit closing (default is full CRUD)', async () => {
      write('src/models/Customer.ts', CUSTOMER_MODEL);
      write(
        'src/recipes.ts',
        RECIPE(`  static exposure = 'ui-only' as const;`, 'Customer'),
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toContain('Customer is exposed');
    });

    it('rejects any other value', async () => {
      write('src/models/Payroll.ts', CLOSED_MODEL);
      write('src/recipes.ts', RECIPE(`  static exposure = 'public';`));
      const { results } = await scan();
      expect(messages(results).join('\n')).toContain(
        "exposure must be 'ui-only'",
      );
    });
  });

  describe('cross-recipe consistency', () => {
    const TWO = (a: string, b: string) => `
import { SmrtRecipe } from '${CORE}';
import { Order } from './models/Order.js';
export class A extends SmrtRecipe {
  static id = 'shop.a';
  static label = 'A';
  static summary = 'A.';
  static models = [Order];
${a}
}
export class B extends SmrtRecipe {
  static id = 'shop.b';
  static label = 'B';
  static summary = 'B.';
  static models = [Order];
${b}
}
`;

    it('rejects the same nav key over one model in two recipes', async () => {
      const nav = `static nav = [{ label: 'Open', model: Order, key: 'open', filter: { field: 'status', value: 'open' } }];`;
      write('src/recipes.ts', TWO(nav, nav));
      const { results } = await scan();
      expect(messages(results).join('\n')).toContain(
        'nav key `open` over Order is already used by recipe shop.a',
      );
    });

    it('rejects one group id with two labels', async () => {
      write(
        'src/recipes.ts',
        TWO(
          `static group = { id: 'billing', label: 'Billing' };`,
          `static group = { id: 'billing', label: 'Invoices' };`,
        ),
      );
      const { results } = await scan();
      expect(messages(results).join('\n')).toContain(
        'group `billing` is labelled "Invoices" here but "Billing"',
      );
    });

    it('rejects one section id with two labels but accepts matching ones', async () => {
      write(
        'src/recipes.ts',
        TWO(
          `static section = { id: 'sales', label: 'Sales' };`,
          `static section = { id: 'sales', label: 'Selling' };`,
        ),
      );
      expect(messages((await scan()).results).join('\n')).toContain(
        'section `sales` is labelled',
      );
      write(
        'src/recipes.ts',
        TWO(
          `static section = { id: 'sales', label: 'Sales' };`,
          `static section = { id: 'sales', label: 'Sales' };`,
        ),
      );
      expect((await scan()).results.errors).toEqual([]);
    });
  });

  it('RECIPE_SHELL_SLOTS matches smrt-svelte SHELL_SLOTS (#3708)', () => {
    const source = readFileSync(
      join(
        __dirname,
        '../../../smrt-svelte/src/components/workspace/admin-shell/slots.ts',
      ),
      'utf8',
    );
    const body = /SHELL_SLOTS: readonly ShellSlot\[\] = \[([^\]]*)\]/.exec(
      source,
    )?.[1];
    const slots = [...(body ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(slots.length).toBeGreaterThan(0);
    expect([...RECIPE_SHELL_SLOTS]).toEqual(slots);
  });
});
