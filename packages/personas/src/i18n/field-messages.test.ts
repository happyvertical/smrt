import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

const expected = [
  'personas.fields.AgentPersona.actsAsProfileId.label',
  'personas.fields.AgentPersona.agentClass.label',
  'personas.fields.AgentPersona.allowedTools.label',
  'personas.fields.AgentPersona.contextId.label',
  'personas.fields.AgentPersona.contextType.label',
  'personas.fields.AgentPersona.enabled.label',
  'personas.fields.AgentPersona.instructions.label',
  'personas.fields.AgentPersona.memoryScope.label',
  'personas.fields.AgentPersona.name.label',
  'personas.fields.AgentPersona.priority.label',
  'personas.fields.AgentPersona.runAsUserId.label',
  'personas.fields.DirectiveProposal.activatedOverrideId.label',
  'personas.fields.DirectiveProposal.agentClass.label',
  'personas.fields.DirectiveProposal.confidence.label',
  'personas.fields.DirectiveProposal.currentInstructions.label',
  'personas.fields.DirectiveProposal.evidence.label',
  'personas.fields.DirectiveProposal.fingerprint.label',
  'personas.fields.DirectiveProposal.personaId.label',
  'personas.fields.DirectiveProposal.promptKey.label',
  'personas.fields.DirectiveProposal.proposedBy.label',
  'personas.fields.DirectiveProposal.proposedInstructions.label',
  'personas.fields.DirectiveProposal.rationale.label',
  'personas.fields.DirectiveProposal.reviewNote.label',
  'personas.fields.DirectiveProposal.reviewedAt.label',
  'personas.fields.DirectiveProposal.reviewedBy.label',
  'personas.fields.DirectiveProposal.status.label',
  'personas.fields.Feedback.actorId.label',
  'personas.fields.Feedback.agentClass.label',
  'personas.fields.Feedback.comment.label',
  'personas.fields.Feedback.correction.label',
  'personas.fields.Feedback.correlationId.label',
  'personas.fields.Feedback.correlationType.label',
  'personas.fields.Feedback.key.label',
  'personas.fields.Feedback.memoryScope.label',
  'personas.fields.Feedback.metadata.label',
  'personas.fields.Feedback.metric.label',
  'personas.fields.Feedback.personaId.label',
  'personas.fields.Feedback.rating.label',
  'personas.fields.Feedback.reinforcedAt.label',
  'personas.fields.Feedback.scope.label',
  'personas.fields.Feedback.signalType.label',
  'personas.fields.Feedback.source.label',
  'personas.fields.Feedback.success.label',
];
describe('stock field-policy identity messages', () => {
  it('covers only the known npm/class/field identities in both locales', () => {
    expect(Object.keys(fieldEnglishMessages).sort()).toEqual(expected);
    expect(Object.keys(fieldSpanishMessages).sort()).toEqual(expected);
    expect(
      Object.keys(fieldEnglishMessages).some((key) =>
        key.endsWith('.tenantId.label'),
      ),
    ).toBe(false);
    expect(
      fieldEnglishMessages['foreign.fields.Custom.secret.label'],
    ).toBeUndefined();
    for (const key of expected) {
      expect(
        messageCatalog.messages.find((m) => m.key === key && m.locale === 'en')
          ?.template,
      ).toBe(fieldEnglishMessages[key]);
      expect(
        messageCatalog.messages.find((m) => m.key === key && m.locale === 'es')
          ?.template,
      ).toBe(fieldSpanishMessages[key]);
    }
  });
});
