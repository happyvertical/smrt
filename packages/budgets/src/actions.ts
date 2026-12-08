/**
 * Service-backed actions behind the generated REST, MCP and CLI surface.
 *
 * Each action resolves the signed-in caller from the ambient context
 * (`resolveActionPrincipal`), validates the body, and delegates to
 * {@link BudgetService}. The generated create/update/delete routes stay
 * closed; these actions are the only writes, so every transport applies the
 * same rules (UI/API/MCP parity).
 *
 * @packageDocumentation
 */

import type { SmrtClassOptions } from '@happyvertical/smrt-core';
import {
  BudgetActionError,
  domainCall,
  resolveActionPrincipal,
} from './principal.js';
import { BudgetService } from './service.js';
import type { BudgetSubject } from './types.js';

type Body = Record<string, unknown>;

function asBody(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BudgetActionError(
      400,
      'invalid_request',
      'The action body must be a JSON object.',
    );
  }
  return value as Body;
}

function text(body: Body, key: string, required = false): string | undefined {
  const value = body[key];
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new BudgetActionError(
        400,
        'invalid_request',
        `${key} is required.`,
      );
    }
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new BudgetActionError(
      400,
      'invalid_request',
      `${key} must be a string.`,
    );
  }
  return value;
}

function integer(body: Body, key: string): number | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new BudgetActionError(
      400,
      'invalid_request',
      `${key} must be an integer number of minor units.`,
    );
  }
  return value;
}

function subjectOf(body: Body): BudgetSubject {
  const raw = body.subject;
  if (!raw || typeof raw !== 'object') {
    throw new BudgetActionError(
      400,
      'invalid_request',
      'subject is required: { type, id }.',
    );
  }
  const subject = raw as Body;
  return {
    type: text(subject, 'type', true) as string,
    id: text(subject, 'id', true) as string,
  };
}

function termsOf(body: Body) {
  return {
    currency: text(body, 'currency'),
    plannedMinor: integer(body, 'plannedMinor'),
    capMinor: integer(body, 'capMinor'),
    periodKind: text(body, 'periodKind') as 'one_off' | 'recurring' | undefined,
    interval: text(body, 'interval') as never,
    startsOn: text(body, 'startsOn'),
    endsOn: text(body, 'endsOn'),
  };
}

async function run<T>(
  options: SmrtClassOptions,
  fn: (
    service: BudgetService,
    principal: Awaited<ReturnType<typeof resolveActionPrincipal>>,
  ) => Promise<T>,
): Promise<T> {
  return await domainCall(async () => {
    const principal = await resolveActionPrincipal(options);
    const db = (options.db ?? options.persistence) as never;
    return await fn(new BudgetService({ db }), principal);
  });
}

/** `createBudget`: a draft budget for a subject. */
export async function createBudgetAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) => {
    const terms = termsOf(body);
    return service.createBudget(principal, {
      ...terms,
      subject: subjectOf(body),
      currency: terms.currency as string,
      plannedMinor: terms.plannedMinor as number,
      name: text(body, 'name'),
      notes: text(body, 'notes'),
    });
  });
}

/** `reviseBudget`: change terms (new revision) or name and notes. */
export async function reviseBudgetAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) => {
    const terms = termsOf(body);
    return service.reviseBudget(principal, {
      budgetId: text(body, 'budgetId', true) as string,
      ...Object.fromEntries(
        Object.entries(terms).filter(([, value]) => value !== undefined),
      ),
      name: text(body, 'name'),
      notes: text(body, 'notes'),
    });
  });
}

/** `closeBudget`: final. */
export async function closeBudgetAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) =>
    service.closeBudget(principal, text(body, 'budgetId', true) as string),
  );
}

/** `requestBudgetApproval`: ask a person to approve the current revision. */
export async function requestBudgetApprovalAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, async (service, principal) => {
    const { budget, approvalRequestId } = await service.requestApproval(
      principal,
      text(body, 'budgetId', true) as string,
    );
    return {
      budgetId: String(budget.id),
      approvalRequestId,
      status: budget.status,
    };
  });
}

/** `decideBudget`: a person approves or rejects the current revision. */
export async function decideBudgetAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) => {
    const decision = text(body, 'decision', true);
    if (decision !== 'approve' && decision !== 'reject') {
      throw new BudgetActionError(
        400,
        'invalid_request',
        "decision must be 'approve' or 'reject'.",
      );
    }
    return service.decide(principal, text(body, 'budgetId', true) as string, {
      decision,
      reason: text(body, 'reason'),
    });
  });
}

/** `linkCommitment`: count a purchase commitment against a budget. */
export async function linkCommitmentAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) =>
    service.linkCommitment(principal, {
      budgetId: text(body, 'budgetId', true) as string,
      commitmentId: text(body, 'commitmentId', true) as string,
      note: text(body, 'note'),
    }),
  );
}

/** `unlinkCommitment`: stop counting a commitment against a budget. */
export async function unlinkCommitmentAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) =>
    service.unlinkCommitment(principal, {
      budgetId: text(body, 'budgetId', true) as string,
      commitmentId: text(body, 'commitmentId', true) as string,
    }),
  );
}

/** `budgetPosition`: planned, approved, committed, spent, remaining. */
export async function budgetPositionAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) =>
    service.position(principal, subjectOf(body)),
  );
}

/** `maySpend`: the spend check agents call before a paid action. */
export async function maySpendAction(
  options: SmrtClassOptions,
  input: unknown,
) {
  const body = asBody(input);
  return run(options, (service, principal) =>
    service.maySpend(principal, {
      subject: subjectOf(body),
      amountMinor: body.amountMinor as number,
      currency: (text(body, 'currency') ?? '') as string,
      purpose: text(body, 'purpose'),
    }),
  );
}
