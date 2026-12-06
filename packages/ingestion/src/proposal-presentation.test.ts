import { describe, expect, it } from 'vitest';
import type { ProposalCatalogEntry } from './proposal-dto.js';
import {
  proposalCandidateCaption,
  proposalCatalogPresentation,
} from './svelte/proposal-presentation.js';

describe('review-only handler presentation', () => {
  it('uses only supported keys and leaves user labels, provider instructions and schemas untouched', () => {
    const entry: ProposalCatalogEntry = {
      id: 'host:create',
      version: '1',
      label: 'Caller title',
      description: 'Canonical provider instruction',
      labelKey: 'stock.label',
      descriptionKey: 'stock.description',
      kind: 'operation',
      capability: null,
      argsSchema: { type: 'object' },
      references: {},
      operation: { model: 'host:Record', action: 'create', version: '1' },
    };
    let locale = 'es';
    const translator = {
      hasMessage: (key: string) =>
        key === 'stock.label' || key === 'stock.description',
      t: (key: string) =>
        locale === 'es'
          ? key === 'stock.label'
            ? 'Crear registro'
            : 'Revisar la creación propuesta.'
          : key === 'stock.label'
            ? 'Create record'
            : 'Review proposed creation.',
    };
    const projected = proposalCatalogPresentation(entry, translator);
    expect(projected.label).toBe('Crear registro');
    expect(projected.argsSchema).toBe(entry.argsSchema);
    expect(projected.operation).toBe(entry.operation);
    expect(entry.description).toBe('Canonical provider instruction');
    locale = 'en';
    expect(proposalCatalogPresentation(entry, translator).label).toBe(
      'Create record',
    );
    expect(
      proposalCatalogPresentation(
        { ...entry, labelKey: 'unknown', descriptionKey: undefined },
        translator,
      ),
    ).toMatchObject({ label: 'Caller title', description: entry.description });
    expect(
      proposalCatalogPresentation(
        { ...entry, labelKey: undefined, descriptionKey: undefined },
        translator,
      ),
    ).toMatchObject({ label: 'Caller title', description: entry.description });
    expect(
      proposalCandidateCaption(
        'Caller caption',
        { ...entry, candidateLabelKey: 'stock.label' },
        translator,
      ),
    ).toBe('Create record');
    expect(
      proposalCandidateCaption(
        'Caller caption',
        { ...entry, candidateLabelKey: 'unknown' },
        translator,
      ),
    ).toBe('Caller caption');
    expect(proposalCandidateCaption('Caller caption', entry, translator)).toBe(
      'Caller caption',
    );
  });
});
