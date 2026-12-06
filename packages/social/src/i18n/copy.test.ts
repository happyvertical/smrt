import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';

const spanish = new Map(
  messageCatalog.messages
    .filter(({ locale }) => locale === 'es')
    .map(({ key, template }) => [key, template]),
);

describe('Social Spanish recipe and field copy', () => {
  it('describes planning publication as distinct from publishing', () => {
    expect(
      spanish.get(
        'social.recipe.write_posts_for_your_youtube_x_threads_and_bluesky_accounts_plan_when_they_go_out_and_see_how_each_one_did',
      ),
    ).toContain('planifica cuándo quieres publicarlas');
    expect(
      spanish.get('social.fields.SocialPost.scheduledAt.description'),
    ).toContain(
      'la publicación es un paso independiente que debe ejecutar tu aplicación',
    );
  });

  it('describes post types and states with Spanish terms', () => {
    expect(spanish.get('social.fields.SocialPost.postType.description')).toBe(
      'El tipo de publicación: texto, enlace, imagen o vídeo.',
    );
    expect(spanish.get('social.fields.SocialPost.status.description')).toBe(
      'El estado de la publicación: borrador, pendiente de publicación, publicada o fallida.',
    );
    expect(
      spanish.get('social.fields.SocialPost.postType.values.text.label'),
    ).toBe('Texto');
    expect(
      spanish.get('social.fields.SocialPost.status.values.draft.label'),
    ).toBe('Borrador');
  });
});
