import { describe, expect, it } from 'vitest';
import { evaluateContentPublishReadiness } from './publish-readiness';

describe('evaluateContentPublishReadiness', () => {
  it('returns null when the draft is not being published', () => {
    expect(
      evaluateContentPublishReadiness({
        status: 'draft',
        contentId: 'content-1',
        reviewProfileKey: 'publication',
        reviewProfiles: [],
        enforce: true,
      }),
    ).toBeNull();
  });

  it('blocks unsaved publication when enforcement is enabled', () => {
    expect(
      evaluateContentPublishReadiness({
        status: 'published',
        contentId: null,
        reviewProfileKey: 'publication',
        reviewProfiles: [],
        enforce: true,
      }),
    ).toMatchObject({
      level: 'blocked',
      disableSave: true,
    });
  });

  it('warns when blocking requirements are not satisfied', () => {
    expect(
      evaluateContentPublishReadiness({
        status: 'published',
        contentId: 'content-2',
        reviewProfileKey: 'publication',
        reviewProfiles: [
          {
            profileKey: 'publication',
            ready: false,
            complete: false,
            requirements: [
              {
                label: 'Safety Review',
                blocking: true,
                missing: true,
                stale: false,
                satisfied: false,
                latestStatus: null,
              },
            ],
          },
        ],
        enforce: false,
      }),
    ).toMatchObject({
      level: 'advisory',
      disableSave: false,
      details: ['Safety Review: not run yet'],
    });
  });

  it('treats stale blocking reviews as requiring a rerun', () => {
    expect(
      evaluateContentPublishReadiness({
        status: 'published',
        contentId: 'content-2',
        reviewProfileKey: 'publication',
        reviewProfiles: [
          {
            profileKey: 'publication',
            ready: false,
            complete: false,
            requirements: [
              {
                label: 'Facts Review',
                blocking: true,
                missing: false,
                stale: true,
                satisfied: false,
                latestStatus: 'passed',
              },
            ],
          },
        ],
        enforce: true,
      }),
    ).toMatchObject({
      level: 'blocked',
      disableSave: true,
      details: ['Facts Review: stale, rerun required'],
    });
  });

  it('returns ready when the publication profile is fully satisfied', () => {
    expect(
      evaluateContentPublishReadiness({
        status: 'published',
        contentId: 'content-3',
        reviewProfileKey: 'publication',
        reviewProfiles: [
          {
            profileKey: 'publication',
            ready: true,
            complete: true,
            requirements: [
              {
                label: 'Safety Review',
                blocking: true,
                missing: false,
                stale: false,
                satisfied: true,
                latestStatus: 'passed',
              },
            ],
          },
        ],
        enforce: true,
      }),
    ).toMatchObject({
      level: 'ready',
      disableSave: false,
    });
  });
});

it('localizes every readiness branch without changing publication authority or custom requirement labels', async () => {
  const { spanishMessages } = await import('./i18n/spanish.js');
  const translate = (key: string, variables?: Record<string, unknown>) =>
    (spanishMessages[key] ?? key).replace(/\{(\w+)\}/g, (_, name) =>
      String(variables?.[name] ?? ''),
    );
  const options = {
    status: 'published',
    contentId: 'content',
    reviewProfileKey: 'publication',
    enforce: true,
    reviewProfiles: [
      {
        profileKey: 'publication',
        ready: false,
        complete: false,
        requirements: [
          {
            label: 'Host custom review',
            blocking: true,
            missing: true,
            stale: false,
            satisfied: false,
            latestStatus: null,
          },
        ],
      },
    ],
  };
  const english = evaluateContentPublishReadiness(options);
  const spanish = evaluateContentPublishReadiness({ ...options, translate });
  expect(spanish).toMatchObject({
    level: english?.level,
    disableSave: english?.disableSave,
    title: 'Las revisiones bloqueantes deben aprobarse',
    details: ['Host custom review: aún no se ha ejecutado'],
  });
  expect(
    evaluateContentPublishReadiness({ ...options, translate, contentId: null })
      ?.title,
  ).toBe('La publicación necesita un borrador guardado');
  expect(
    evaluateContentPublishReadiness({
      ...options,
      translate,
      reviewProfiles: [],
    })?.title,
  ).toBe('No hay ningún perfil de publicación configurado');
  const advisory = evaluateContentPublishReadiness({
    ...options,
    translate,
    reviewProfiles: options.reviewProfiles.map((profile) => ({
      ...profile,
      requirements: profile.requirements.map((requirement) => ({
        ...requirement,
        blocking: false,
      })),
    })),
  });
  expect(advisory).toMatchObject({
    level: 'advisory',
    disableSave: false,
    details: ['Host custom review: aún no se ha ejecutado'],
  });
  expect(
    evaluateContentPublishReadiness({ ...options, translate: (key) => key }),
  ).toEqual(english);
});
