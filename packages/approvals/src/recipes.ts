/**
 * Declared recipes for smrt-approvals (#4409): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { ApprovalEvent } from './models/ApprovalEvent.js';
import { ApprovalPolicy } from './models/ApprovalPolicy.js';
import { ApprovalRequest } from './models/ApprovalRequest.js';

/**
 * Approvals: who has to say yes before something happens. Every model is
 * exposed read-only (`list`/`get`); the approval service is the only write
 * path, so the generated screens find and read, never change.
 */
export class ApprovalsRecipe extends SmrtRecipe {
  static id = 'approvals.requests';
  static help = './requests.recipe.md';
  static label = 'Approvals';
  static labelKey = 'approvals.recipes.approvals.requests.label';
  static summary =
    'See what is waiting for a yes, who decided what, and the rules each kind of approval follows.';
  static summaryKey = 'approvals.recipes.approvals.requests.summary';
  static synonyms = [
    'approvals',
    'approval requests',
    'sign-off',
    'sign off',
    'authorisation',
    'authorization',
    'review queue',
    'waiting for approval',
  ];
  static section = {
    id: 'approvals',
    label: 'Approvals',
    labelKey: 'approvals.recipes.approvals.requests.section.label',
    icon: 'briefcase',
    description: 'Who has to say yes before something happens.',
    descriptionKey: 'approvals.recipes.approvals.requests.section.description',
  };
  static models = [ApprovalRequest, ApprovalEvent, ApprovalPolicy];
  static nav = [
    {
      label: 'Requests',
      labelKey:
        'approvals.recipes.approvals.requests.nav.approvalrequest.label',
      model: ApprovalRequest,
      icon: 'fileText',
      description:
        'Everything waiting for a yes or already decided, and where each one stands.',
      descriptionKey:
        'approvals.recipes.approvals.requests.nav.approvalrequest.description',
      noun: 'request',
      nounKey: 'approvals.recipes.approvals.requests.nav.approvalrequest.noun',
    },
    {
      label: 'History',
      labelKey: 'approvals.recipes.approvals.requests.nav.approvalevent.label',
      model: ApprovalEvent,
      icon: 'book',
      description: 'Who did what on each request, and when.',
      descriptionKey:
        'approvals.recipes.approvals.requests.nav.approvalevent.description',
      noun: 'history entry',
      nounKey: 'approvals.recipes.approvals.requests.nav.approvalevent.noun',
    },
    {
      label: 'Policies',
      labelKey: 'approvals.recipes.approvals.requests.nav.approvalpolicy.label',
      model: ApprovalPolicy,
      icon: 'settings',
      description:
        'The rules for each kind of approval: how many people must agree and how long a request lasts.',
      descriptionKey:
        'approvals.recipes.approvals.requests.nav.approvalpolicy.description',
      noun: 'policy',
      nounKey: 'approvals.recipes.approvals.requests.nav.approvalpolicy.noun',
    },
  ];
  static options = {
    ApprovalRequest: {
      fields: {
        summary: { order: 1 },
        kind: { order: 2 },
        status: { order: 3 },
        requestedBy: {
          label: 'Requested by',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.requestedby.label',
          order: 4,
        },
        requestedByType: {
          label: 'Requested by a',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.requestedbytype.label',
          order: 5,
        },
        expiresAt: {
          label: 'Expires',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.expiresat.label',
          order: 6,
        },
        decidedAt: {
          label: 'Decided on',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.decidedat.label',
          order: 7,
        },
        subjectType: {
          label: 'What it is about',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.subjecttype.label',
          visibility: 'advanced',
        },
        subjectId: {
          label: 'Which one',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.subjectid.label',
          visibility: 'advanced',
        },
        requiredApprovals: {
          label: 'Approvals needed',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.requiredapprovals.label',
          visibility: 'advanced',
        },
        approvalCount: {
          label: 'Approvals so far',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.approvalcount.label',
          visibility: 'advanced',
        },
        consumedAt: {
          label: 'Used on',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.consumedat.label',
          visibility: 'advanced',
        },
        consumedBy: {
          label: 'Used by',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalrequest.fields.consumedby.label',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        subjectRevisionHash: { visibility: 'hidden' },
        requestKey: { visibility: 'hidden' },
        requiredPermissions: { visibility: 'hidden' },
        version: { visibility: 'hidden' },
      },
    },
    ApprovalEvent: {
      fields: {
        requestId: {
          label: 'Request',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalevent.fields.requestid.label',
          order: 1,
        },
        type: {
          label: 'What happened',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalevent.fields.type.label',
          order: 2,
        },
        actorId: {
          label: 'Who',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalevent.fields.actorid.label',
          order: 3,
        },
        actorType: {
          label: 'Who it was',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalevent.fields.actortype.label',
          order: 4,
        },
        reason: { order: 5 },
        occurredAt: {
          label: 'When',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalevent.fields.occurredat.label',
          order: 6,
        },
        selfApproved: {
          label: 'Decided by the requester',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalevent.fields.selfapproved.label',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        subjectRevisionHash: { visibility: 'hidden' },
        sequence: { visibility: 'hidden' },
        voteKey: { visibility: 'hidden' },
        selfApprovalPermission: { visibility: 'hidden' },
      },
    },
    ApprovalPolicy: {
      fields: {
        kind: { order: 1 },
        requiredApprovals: {
          label: 'Approvals needed',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalpolicy.fields.requiredapprovals.label',
          order: 2,
        },
        ttlMs: {
          label: 'Time limit in milliseconds',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalpolicy.fields.ttlms.label',
          order: 3,
        },
        requiredPermission: {
          label: 'Extra permission needed',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalpolicy.fields.requiredpermission.label',
          order: 4,
        },
        updatedBy: {
          label: 'Last changed by',
          labelKey:
            'approvals.recipes.approvals.requests.options.approvalpolicy.fields.updatedby.label',
          order: 5,
        },
        tenantId: { visibility: 'hidden' },
      },
    },
  } as const;
}
