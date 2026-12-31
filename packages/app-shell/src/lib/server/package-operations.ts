// The operations of the package recipes an app has on (#6693): what a caller
// may run, and running one. The package declares them and does the work; the
// engine checks the caller and holds everything written in one transaction
// (engine.md, "Package recipes"). This file is the shell's one way in for the
// REST route, the tool catalog and the pages, so all three run the same thing
// under the same rules. It names no package.
//
// An operation that cannot be undone never runs from here: it becomes an
// Approval, and only the owner's decision runs it (`approvals.ts`).
import {
  type OperationSchema,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';
import { EngineError, type PackageOperationInfo } from '../../engine/index.ts';
import { type PendingApproval, requestApproval } from './approvals.ts';
import { hostFor } from './host.ts';
import { type Principal, principalFor } from './owner.ts';

/** A recipe id (`inventory.stock`) or an operation name (`postReceipt`). */
const NAME = /^[A-Za-z][A-Za-z0-9._-]{0,127}$/;

export class UnknownPackageOperation extends EngineError {
  constructor() {
    super('That action is not available in this app.', 'not_found');
    this.name = 'UnknownPackageOperation';
  }
}

/** The operations the owner may run now, in the order their packages list them. */
export async function listPackageOperations(
  owner: Principal,
): Promise<PackageOperationInfo[]> {
  const host = await hostFor('live');
  // An app with no package on has none; the worker is not asked.
  if (!host.def.recipes?.length) return [];
  return host.packageOperations(principalFor(owner, host.def));
}

/** One operation by recipe and name, or a refusal that tells nothing more. */
export async function findPackageOperation(
  owner: Principal,
  recipe: string,
  operation: string,
): Promise<PackageOperationInfo> {
  if (!NAME.test(recipe) || !NAME.test(operation))
    throw new UnknownPackageOperation();
  const found = (await listPackageOperations(owner)).find(
    (o) => o.recipe === recipe && o.name === operation,
  );
  if (!found) throw new UnknownPackageOperation();
  return found;
}

export interface PackageOperationDone {
  status: 'done';
  recipe: string;
  operation: string;
  /** What the package answered. */
  result: unknown;
}

function plainInput(input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input))
    throw new EngineError('The action needs its details as an object.');
  return input as Record<string, unknown>;
}

/**
 * Run one package operation as the owner. A `destructive` one is not run: it
 * is recorded as a pending Approval (asking twice for the same thing reuses
 * the same one), and runs when the owner approves it.
 */
export async function runPackageOperation(
  owner: Principal,
  recipe: string,
  operation: string,
  input: unknown,
): Promise<PackageOperationDone | PendingApproval> {
  const details = plainInput(input);
  const info = await findPackageOperation(owner, recipe, operation);
  const host = await hostFor('live');
  if (info.effect === 'destructive') {
    // Asked before the approval exists: one approved while changes wait
    // would be used up by the engine's refusal.
    if (host.frozen)
      throw new EngineError(
        'Apply or discard your waiting changes first.',
        'changes_waiting',
      );
    // What waits for approval is kept and shown as it was given, so it is
    // checked now, by the rule the package itself runs with (a wrong request must not sit there to fail on approval)
    // and it never holds a credential.
    const wrong = validateOperationInput(
      info.inputSchema as unknown as OperationSchema,
      details,
      'details',
    );
    if (wrong) throw new EngineError(wrong);
    if ((info as { secretFields?: readonly string[] }).secretFields?.length)
      throw new EngineError(
        'This action takes a credential, so it cannot wait for approval here.',
      );
    return requestApproval(
      { kind: 'package-operation', recipe, operation, input: details },
      {
        summary: info.description,
        risky: true,
        preview: { recipe, operation, input: details },
      },
      owner.id,
    );
  }
  const result = await host.packageOperation(
    principalFor(owner, host.def),
    recipe,
    operation,
    details,
  );
  return { status: 'done', recipe, operation, result };
}

/** A record list this long is offered whole; a longer one is cut here. */
const CHOICES = 500;

/**
 * The records a form's field picks from: those of the app's own list for the
 * package model (`<package>:<Class>`), or null when the app has no such list.
 * This is the one place that changes when the engine can read a package's
 * records the app has no list for.
 */
export async function operationChoices(
  owner: Principal,
  packageModel: string,
  among?: { field: string; values: readonly string[] },
): Promise<{ model: string; rows: Record<string, unknown>[] } | null> {
  const host = await hostFor('live');
  const model = Object.keys(host.def.models).find(
    (name) => host.def.models[name].extends === packageModel,
  );
  if (!model) return null;
  const rows = await host.list(principalFor(owner, host.def), model, CHOICES);
  return {
    model,
    rows: among
      ? rows.filter((row) => among.values.includes(String(row[among.field])))
      : rows,
  };
}
