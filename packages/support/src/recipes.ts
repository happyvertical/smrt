/**
 * Declared recipes for smrt-support (#4409, #4437): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { SupportCase } from './models/support-case.js';
import { SupportInteraction } from './models/support-interaction.js';
import { SupportSpecialist } from './models/support-specialist.js';

/** Support tickets: Track what customers ask for help with, until it is solved. */
export class SupportTicketsRecipe extends SmrtRecipe {
  static id = 'support.tickets';
  static help = './tickets.recipe.md';
  static label = 'Support';
  static labelKey = 'support.recipe.support';
  static summary =
    'Keep every customer request for help in one place until it is solved.';
  static summaryKey =
    'support.recipe.keep_every_customer_request_for_help_in_one_place_until_it_is_solved';
  static synonyms = [
    'support tickets',
    'tickets',
    'helpdesk',
    'help desk',
    'customer support',
    'cases',
  ];
  static section = {
    id: 'support',
    label: 'Support',
    labelKey: 'support.recipe.support',
    icon: 'users',
    description: 'Help your customers and keep track of every request.',
    descriptionKey:
      'support.recipe.help_your_customers_and_keep_track_of_every_request',
  };
  static models = [SupportCase, SupportInteraction, SupportSpecialist];
  static nav = [
    {
      label: 'Tickets',
      labelKey: 'support.recipe.tickets',
      model: SupportCase,
      icon: 'fileText',
      description:
        'Every request for help, who is handling it and where it stands.',
      descriptionKey:
        'support.recipe.every_request_for_help_who_is_handling_it_and_where_it_stands',
      noun: 'ticket',
      nounKey: 'support.recipe.ticket',
    },
    {
      label: 'Messages',
      labelKey: 'support.recipe.messages',
      model: SupportInteraction,
      icon: 'book',
      description:
        'What was said on each ticket, by the customer or your team.',
      descriptionKey:
        'support.recipe.what_was_said_on_each_ticket_by_the_customer_or_your_team',
      noun: 'message',
      nounKey: 'support.recipe.message',
    },
    {
      label: 'Support team',
      labelKey: 'support.recipe.support_team',
      model: SupportSpecialist,
      icon: 'users',
      description: 'The people who answer tickets and when they are available.',
      descriptionKey:
        'support.recipe.the_people_who_answer_tickets_and_when_they_are_available',
      noun: 'team member',
      nounKey: 'support.recipe.team_member',
    },
  ];
  static options = {
    SupportCase: {
      fields: {
        caseNumber: {
          label: 'Ticket number',
          labelKey: 'support.recipe.ticket_number',
          order: 1,
        },
        subject: { order: 2 },
        description: { order: 3 },
        status: { order: 4 },
        priority: { order: 5 },
        clientProfileId: {
          label: 'Customer',
          labelKey: 'support.recipe.customer',
          order: 6,
        },
        assignedSpecialistId: {
          label: 'Assigned to',
          labelKey: 'support.recipe.assigned_to',
          order: 7,
        },
        tenantId: { visibility: 'hidden' },
        assignedAt: { visibility: 'hidden' },
        escalatedAt: { visibility: 'hidden' },
        acknowledgedAt: { visibility: 'hidden' },
        firstRespondedAt: { visibility: 'hidden' },
        humanRequestedAt: { visibility: 'hidden' },
        resolvedAt: { visibility: 'hidden' },
        closedAt: { visibility: 'hidden' },
        lastReopenedAt: { visibility: 'hidden' },
        severity: { visibility: 'advanced' },
        category: { visibility: 'advanced' },
        sensitive: { visibility: 'advanced' },
        channelKind: { visibility: 'advanced' },
        openedByProfileId: { visibility: 'advanced' },
        resolutionSummary: { visibility: 'advanced' },
        projectId: { visibility: 'hidden' },
        bindingId: { visibility: 'hidden' },
        threadKey: { visibility: 'hidden' },
        planId: { visibility: 'hidden' },
        planSnapshot: { visibility: 'hidden' },
        preferredSpecialistId: { visibility: 'hidden' },
        escalationLevel: { visibility: 'hidden' },
        resolvedByProfileId: { visibility: 'hidden' },
        resolutionKind: { visibility: 'hidden' },
        reopenCount: { visibility: 'hidden' },
        aiEnabled: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    SupportInteraction: {
      fields: {
        body: {
          label: 'Message',
          labelKey: 'support.recipe.message_field',
          order: 1,
        },
        caseId: {
          label: 'Ticket',
          labelKey: 'support.recipe.ticket_field',
          order: 2,
        },
        direction: { order: 3 },
        tenantId: { visibility: 'hidden' },
        channelKind: { visibility: 'advanced' },
        actorKind: { visibility: 'advanced' },
        authorProfileId: { visibility: 'advanced' },
        sourceType: { visibility: 'hidden' },
        sourceId: { visibility: 'hidden' },
        sourceKey: { visibility: 'hidden' },
        rfcMessageId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    SupportSpecialist: {
      fields: {
        displayName: {
          label: 'Name',
          labelKey: 'support.recipe.name',
          order: 1,
        },
        status: { order: 2 },
        tenantId: { visibility: 'hidden' },
        profileId: { visibility: 'advanced' },
        languages: { visibility: 'advanced' },
        timezone: { visibility: 'advanced' },
        maxConcurrentCases: {
          label: 'Most tickets at once',
          labelKey: 'support.recipe.most_tickets_at_once',
          visibility: 'advanced',
        },
        onCallPriority: { visibility: 'hidden' },
        notes: { visibility: 'advanced' },
        metadata: { visibility: 'hidden' },
      },
    },
  } as const;
}
