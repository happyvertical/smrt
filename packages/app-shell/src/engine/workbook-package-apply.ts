// Run a reviewed workbook plan through the app's package operations (#6692).
// Every write is the package's own: this file asks for the operations a plan
// lists, in order and all together, and has an earlier answer handed to the
// step that reads it. A row a package refuses leaves nothing of the import
// behind.
import type { Workbook } from '@happyvertical/spreadsheets';
import { EngineError } from './errors.ts';
import type { AppHost } from './host.ts';
import type { EnginePrincipal } from './principal.ts';
import {
  planWorkbookPackageImport,
  type WorkbookPackagePlan,
  type WorkbookPackageRun,
  workbookPackageReplayKey,
} from './workbook-package-plan.ts';
import type {
  PackageBatchResult,
  PackageOperationStep,
} from './worker-protocol.ts';

/** How the import reaches the app's package operations. */
export interface WorkbookPackageRunner {
  /** Run every step, in order, saving all of them or none. */
  runAll(steps: PackageOperationStep[]): Promise<PackageBatchResult>;
}

/** A row its package refused, in the package's own words. */
export class WorkbookPackageRefusal extends Error {
  constructor(
    readonly run: WorkbookPackageRun,
    /** What the package answered. */
    readonly reason: string,
  ) {
    super(
      `Worksheet “${run.sheet}”, row ${run.rows[0]}: ${reason} Nothing from this workbook was saved. Fix this row and import the workbook again.`,
    );
    this.name = 'WorkbookPackageRefusal';
  }
}

export interface WorkbookPackageReceipt {
  fingerprint: string;
  /** Operations asked for, each answered by its package. */
  ran: number;
  /** What each run's package answered (the ids it made or found), by run id. */
  answers: Record<string, Record<string, unknown>>;
}

/** The plan's runs as one batch: a later run reads an earlier one by place. */
export function workbookPackageSteps(
  plan: WorkbookPackagePlan,
): PackageOperationStep[] {
  const place = new Map(plan.runs.map((run, at) => [run.id, at]));
  return plan.runs.map((run) => {
    const input: Record<string, unknown> = { ...workbookPackageReplayKey(run) };
    const from: NonNullable<PackageOperationStep['from']> = {};
    for (const [name, value] of Object.entries(run.input)) {
      if (typeof value !== 'object') {
        input[name] = value;
        continue;
      }
      const step = place.get(value.run);
      if (step === undefined)
        throw new EngineError(
          `Worksheet “${run.sheet}”, row ${run.rows[0]}: a step reads one that is not in the plan. Check the mapping.`,
          'invalid',
        );
      from[name] = { step, result: value.result };
    }
    return {
      recipe: run.recipe,
      operation: run.operation,
      input,
      ...(Object.keys(from).length ? { from } : {}),
    };
  });
}

/**
 * Ask for every operation of `plan`, in its order, as one piece of work. A
 * refusal names the worksheet row and the package's reason, and nothing of
 * the plan is saved.
 */
export async function applyWorkbookPackagePlan(
  runner: WorkbookPackageRunner,
  plan: WorkbookPackagePlan,
): Promise<WorkbookPackageReceipt> {
  if (!plan.runs.length)
    return { fingerprint: plan.fingerprint, ran: 0, answers: {} };
  const result = await runner.runAll(workbookPackageSteps(plan));
  // A reason a row was not saved is the row's. Who may ask, the app's
  // limits, a busy database and waiting changes are not about a row and
  // keep the engine's own error.
  if (!result.ok)
    throw new WorkbookPackageRefusal(plan.runs[result.step], result.message);
  return {
    fingerprint: plan.fingerprint,
    ran: plan.runs.length,
    answers: Object.fromEntries(
      plan.runs.map((run, at) => {
        const answer = result.results[at];
        return [
          run.id,
          typeof answer === 'object' && answer !== null
            ? (answer as Record<string, unknown>)
            : {},
        ];
      }),
    ),
  };
}

/**
 * What an import of `book` through `mapping` would do in this app, for the
 * person to review. Reads what the caller may run; writes nothing.
 */
export async function reviewWorkbookPackageImport(
  host: AppHost,
  principal: EnginePrincipal,
  book: Workbook,
  mapping: unknown,
): Promise<WorkbookPackagePlan> {
  return planWorkbookPackageImport(
    book,
    mapping,
    await host.packageOperations(principal),
  );
}

/**
 * Import `book` as reviewed. `reviewed` is the fingerprint of the plan the
 * person saw: when the workbook, the mapping or what the app offers gives
 * another plan now, nothing is run.
 */
export async function importWorkbookPackages(
  host: AppHost,
  principal: EnginePrincipal,
  book: Workbook,
  mapping: unknown,
  reviewed: string,
): Promise<WorkbookPackageReceipt> {
  const plan = await reviewWorkbookPackageImport(
    host,
    principal,
    book,
    mapping,
  );
  if (plan.fingerprint !== reviewed)
    throw new EngineError(
      'The workbook or the app changed after this review. Review the rows again.',
      'refused',
    );
  return applyWorkbookPackagePlan(
    { runAll: (steps) => host.packageOperationBatch(principal, steps) },
    plan,
  );
}
