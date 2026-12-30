// Run a reviewed workbook plan through the app's package operations (#6692).
// Every write is the package's own: this file asks for the operations a plan
// lists, in order, and hands an earlier answer to the step that reads it.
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

/** How the import reaches the app's package operations. */
export interface WorkbookPackageRunner {
  /** Run one declared operation. It rejects with the package's own reason. */
  run(
    recipe: string,
    operation: string,
    input: Record<string, unknown>,
  ): Promise<unknown>;
}

/** A row its package refused, in the package's own words. */
export class WorkbookPackageRefusal extends Error {
  constructor(
    readonly run: WorkbookPackageRun,
    /** What the package answered. */
    readonly reason: string,
    /** Operations of this import that ran before it. */
    readonly ranBefore: number,
  ) {
    super(
      `Worksheet “${run.sheet}”, row ${run.rows[0]}: ${reason}${
        ranBefore
          ? ` The ${ranBefore} ${ranBefore === 1 ? 'row' : 'rows'} before it ${ranBefore === 1 ? 'was' : 'were'} saved. Fix this row and import the workbook again: what is saved is not added twice.`
          : ' Nothing was saved.'
      }`,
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

/**
 * Ask for every operation of `plan`, in its order. The first refusal stops
 * the import and names the worksheet row and the package's reason.
 */
export async function applyWorkbookPackagePlan(
  runner: WorkbookPackageRunner,
  plan: WorkbookPackagePlan,
): Promise<WorkbookPackageReceipt> {
  const answers = new Map<string, Record<string, unknown>>();
  let ran = 0;
  for (const run of plan.runs) {
    const input: Record<string, unknown> = { ...workbookPackageReplayKey(run) };
    for (const [name, value] of Object.entries(run.input)) {
      if (typeof value !== 'object') {
        input[name] = value;
        continue;
      }
      const answer = answers.get(value.run)?.[value.result];
      if (typeof answer !== 'string' && typeof answer !== 'number')
        throw new EngineError(
          `Worksheet “${run.sheet}”, row ${run.rows[0]}: an earlier step did not answer with “${value.result}”. Check the mapping.`,
          'invalid',
        );
      input[name] = answer;
    }
    let answer: unknown;
    try {
      answer = await runner.run(run.recipe, run.operation, input);
    } catch (error) {
      // A reason this row was not saved (the package's own, or the app's
      // limits) is the row's. Who may ask, a busy database and waiting
      // changes are not about a row and keep the engine's own error.
      if (!(error instanceof EngineError) || error.code !== 'invalid')
        throw error;
      throw new WorkbookPackageRefusal(run, error.message, ran);
    }
    answers.set(
      run.id,
      typeof answer === 'object' && answer !== null
        ? (answer as Record<string, unknown>)
        : {},
    );
    ran++;
  }
  return {
    fingerprint: plan.fingerprint,
    ran,
    answers: Object.fromEntries(answers),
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
    {
      run: (recipe, operation, input) =>
        host.packageOperation(principal, recipe, operation, input),
    },
    plan,
  );
}
