import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

const expected = [
  'agents.fields.Agent.status.label',
  'agents.fields.AgentConfig.agentClass.label',
  'agents.fields.AgentConfig.agentId.label',
  'agents.fields.AgentConfig.schemaVersion.label',
  'agents.fields.AgentConfig.slotId.label',
  'agents.fields.TenantAgent.agentClass.label',
  'agents.fields.TenantAgent.permissions.label',
  'agents.fields.TenantAgent.status.label',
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
