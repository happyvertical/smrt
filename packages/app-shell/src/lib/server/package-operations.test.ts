// A package's operations through the shell (#6693): the owner route, the
// tool catalog and the approval for one that cannot be undone, all on the one
// server function. The packages are the product's to offer; this suite offers
// the two the engine's own suite uses.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Command } from '../../engine/index.ts';
import { GET as list } from '../../routes/api/shell/package-operations/+server.ts';
import { POST as run } from '../../routes/api/shell/package-operations/[recipe]/[operation]/+server.ts';
import { hostOwner } from '../../test/engine-principal.ts';
import { decideApproval, listApprovalViews } from './approvals.ts';
import { getHost } from './host.ts';
import { offeredPackages, packagesFromEnv } from './offered-packages.ts';
import type { Principal } from './owner.ts';
import { inputProblem } from './package-operations.ts';
import { callTool, toolsFor } from './policy.ts';
import { openShell, type ShellHarness } from './test-support.ts';

const PACKAGES = [
  '@happyvertical/smrt-products',
  '@happyvertical/smrt-inventory',
];
const STOCK = 'inventory.stock';

function event(
  who: Principal | null,
  path: string,
  params: Record<string, string> = {},
  body?: unknown,
  origin?: string,
) {
  const url = new URL(`http://localhost/api/shell/package-operations${path}`);
  return {
    url,
    params,
    request: new Request(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin: origin ?? url.origin,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    locals: who ? { user: { id: who.id }, tenantId: who.tenantId } : {},
  } as never;
}

const post = (
  who: Principal | null,
  recipe: string,
  operation: string,
  body: unknown,
  origin?: string,
) =>
  run(
    event(who, `/${recipe}/${operation}`, { recipe, operation }, body, origin),
  );

describe('what the environment offers', () => {
  it('reads package names and where they are found', () => {
    expect(packagesFromEnv({})).toEqual({});
    expect(
      packagesFromEnv({
        SMRT_APP_SHELL_PACKAGES: ' @acme/stock , plain-package,@acme/stock ',
      }),
    ).toEqual({ packages: ['@acme/stock', 'plain-package'] });
    expect(
      packagesFromEnv({
        SMRT_APP_SHELL_PACKAGES: '@acme/stock',
        SMRT_APP_SHELL_PACKAGES_FROM: '/opt/product/server.js',
      }),
    ).toEqual({
      packages: ['@acme/stock'],
      packagesFrom: '/opt/product/server.js',
    });
  });

  it('refuses a name that could be a path, and a relative place', () => {
    expect(() =>
      packagesFromEnv({ SMRT_APP_SHELL_PACKAGES: '../elsewhere' }),
    ).toThrow(/not a package name/);
    expect(() =>
      packagesFromEnv({
        SMRT_APP_SHELL_PACKAGES: '@acme/stock',
        SMRT_APP_SHELL_PACKAGES_FROM: 'node_modules',
      }),
    ).toThrow(/absolute path/);
  });
});

describe('an app with no package on', () => {
  it('has no operations and loads no package', async () => {
    const shell = await openShell();
    try {
      expect(offeredPackages()).toEqual({});
      const answer = await list(event(shell.owner, ''));
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ operations: [] });
      expect((await post(shell.owner, STOCK, 'postReceipt', {})).status).toBe(
        404,
      );
    } finally {
      await shell.close();
    }
  });
});

describe('an app with a package on', () => {
  let shell: ShellHarness;
  let skuId = '';
  let locationId = '';
  const level = async () => {
    const host = await getHost();
    const rows = await host.list(hostOwner(host, shell.owner.id), 'StockLevel');
    return Number(rows.find((row) => row.skuId === skuId)?.qty ?? 0);
  };

  beforeAll(async () => {
    shell = await openShell({ packages: PACKAGES });
    const host = await getHost();
    // Built per call: the owner's rights follow the lists the app has now.
    const owner = () => hostOwner(host, shell.owner.id);
    const commands: Command[] = [
      { type: 'enableRecipe', recipe: 'products.clothing' },
      { type: 'enableRecipe', recipe: STOCK },
    ];
    for (const command of commands)
      await host.execute(owner(), command, {
        author: shell.owner.id,
        approved: true,
      });
    const product = await host.create(owner(), 'Product', { name: 'Mug' });
    const sku = await host.create(owner(), 'Sku', {
      productId: product.id,
      code: 'MUG-1',
      name: 'Mug, blue',
    });
    skuId = String(sku.id);
  }, 120_000);
  afterAll(async () => {
    await shell?.close();
  });

  it('lists the operations to the owner only', async () => {
    expect((await list(event(null, ''))).status).toBe(401);
    expect((await list(event(shell.member, ''))).status).toBe(403);
    const answer = await list(event(shell.owner, ''));
    expect(answer.status).toBe(200);
    const { operations } = (await answer.json()) as {
      operations: Array<Record<string, unknown>>;
    };
    expect(operations.map((o) => `${o.recipe}/${o.name}`)).toEqual(
      expect.arrayContaining([
        `${STOCK}/setupLocation`,
        `${STOCK}/postReceipt`,
      ]),
    );
    expect(operations.find((o) => o.name === 'postReceipt')).toMatchObject({
      effect: 'write',
      inputSchema: { type: 'object' },
    });
  });

  it('runs one for the owner, and the level changes', async () => {
    expect((await post(null, STOCK, 'setupLocation', {})).status).toBe(401);
    expect((await post(shell.member, STOCK, 'setupLocation', {})).status).toBe(
      403,
    );
    expect(
      (
        await post(
          shell.owner,
          STOCK,
          'setupLocation',
          {},
          'https://elsewhere.test',
        )
      ).status,
    ).toBe(403);

    const made = await post(shell.owner, STOCK, 'setupLocation', {
      operationId: randomUUID(),
      name: 'Shop',
    });
    expect(made.status).toBe(200);
    const location = (await made.json()) as {
      status: string;
      result: { id: string };
    };
    expect(location.status).toBe('done');
    locationId = location.result.id;

    const received = await post(shell.owner, STOCK, 'postReceipt', {
      operationId: randomUUID(),
      skuId,
      locationId,
      qty: 5,
    });
    expect(received.status).toBe(200);
    expect(await level()).toBe(5);
  });

  it("answers a refusal with the package's own reason and writes nothing", async () => {
    const refused = await post(shell.owner, STOCK, 'postIssue', {
      operationId: randomUUID(),
      skuId,
      locationId,
      qty: 9,
    });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toMatch(
      /Insufficient stock/,
    );
    expect(await level()).toBe(5);

    // An operation the app does not have answers like any unknown address.
    expect((await post(shell.owner, STOCK, 'noSuchThing', {})).status).toBe(
      404,
    );
    expect(
      (await post(shell.owner, 'commerce.sales', 'postReceipt', {})).status,
    ).toBe(404);
    expect((await post(shell.owner, STOCK, 'postReceipt', [])).status).toBe(
      400,
    );
  });

  it('refuses while changes wait', async () => {
    const host = await getHost();
    host.setFrozen(true);
    try {
      const blocked = await post(shell.owner, STOCK, 'postReceipt', {
        operationId: randomUUID(),
        skuId,
        locationId,
        qty: 1,
      });
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({ code: 'changes_waiting' });
    } finally {
      host.setFrozen(false);
    }
    expect(await level()).toBe(5);
  });

  it('offers the same operations as tools, under the same rules', async () => {
    expect(await toolsFor(shell.member)).toEqual([]);
    const tools = await toolsFor(shell.owner);
    const receive = tools.find(
      (tool) => tool.packageOperation?.name === 'postReceipt',
    );
    expect(receive).toMatchObject({
      side: 'app',
      risky: false,
      packageOperation: { recipe: STOCK, name: 'postReceipt' },
    });
    const answer = await callTool(shell.owner, String(receive?.name), {
      operationId: randomUUID(),
      skuId,
      locationId,
      qty: 2,
    });
    expect(answer.isError).not.toBe(true);
    expect(answer.structuredContent).toMatchObject({ status: 'done' });
    expect(await level()).toBe(7);

    const issue = tools.find(
      (tool) => tool.packageOperation?.name === 'postIssue',
    );
    // A refusal is thrown with the package's reason, as every tool's is.
    await expect(
      callTool(shell.owner, String(issue?.name), {
        operationId: randomUUID(),
        skuId,
        locationId,
        qty: 90,
      }),
    ).rejects.toThrow(/Insufficient stock/);
    expect(await level()).toBe(7);
  });

  it('turns one that cannot be undone into an approval, run only when decided', async () => {
    const host = await getHost();
    const real = host.packageOperations.bind(host);
    // No shipped operation is marked this way yet; the rule must hold when
    // one is.
    const spy = vi
      .spyOn(host, 'packageOperations')
      .mockImplementation(async (principal) =>
        (await real(principal)).map((o) =>
          o.name === 'postIssue' ? { ...o, effect: 'destructive' } : o,
        ),
      );
    try {
      const input = {
        operationId: randomUUID(),
        skuId,
        locationId,
        qty: 3,
      };
      const asked = await post(shell.owner, STOCK, 'postIssue', input);
      expect(asked.status).toBe(202);
      const pending = (await asked.json()) as {
        status: string;
        approvalId: string;
      };
      expect(pending.status).toBe('pending_approval');
      // Nothing ran, and asking again adds no second approval.
      expect(await level()).toBe(7);
      const again = (await (
        await post(shell.owner, STOCK, 'postIssue', input)
      ).json()) as { approvalId: string };
      expect(again.approvalId).toBe(pending.approvalId);
      expect(await listApprovalViews({ status: 'pending' })).toHaveLength(1);

      // The tool is held the same way.
      const tool = (await toolsFor(shell.owner)).find(
        (t) => t.packageOperation?.name === 'postIssue',
      );
      expect(tool?.risky).toBe(true);
      const held = await callTool(shell.owner, String(tool?.name), input);
      expect(held.pending?.approvalId).toBe(pending.approvalId);
      expect(await level()).toBe(7);

      // While changes wait it is not even asked for.
      host.setFrozen(true);
      const blocked = await post(shell.owner, STOCK, 'postIssue', {
        ...input,
        operationId: randomUUID(),
      });
      host.setFrozen(false);
      expect(blocked.status).toBe(409);
      expect(await listApprovalViews({ status: 'pending' })).toHaveLength(1);

      const outcome = await decideApproval(
        pending.approvalId,
        true,
        shell.owner,
      );
      expect(outcome.status).toBe('approved');
      expect(await level()).toBe(4);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('checking details before they wait for approval', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['skuId', 'qty'],
    properties: {
      skuId: { type: 'string' },
      qty: { type: 'number' },
      lines: { type: 'array' },
    },
  };
  it('names what is missing, unknown or of the wrong kind', () => {
    expect(inputProblem(schema, { skuId: 's', qty: 1 })).toBeNull();
    expect(inputProblem(schema, { skuId: 's', qty: 1, lines: [] })).toBeNull();
    expect(inputProblem(schema, { qty: 1 })).toBe("The action needs 'skuId'.");
    expect(inputProblem(schema, { skuId: 's', qty: 'many' })).toBe(
      "'qty' must be a number.",
    );
    expect(inputProblem(schema, { skuId: 's', qty: 1, all: true })).toBe(
      "The action does not take 'all'.",
    );
    expect(inputProblem(undefined, { anything: 1 })).toBeNull();
  });
});
