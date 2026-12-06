/** Exact shipped Spanish defaults; identifiers and user-provided variables stay literal. */
import type { ApplicationMessageCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
export const spanishCatalog: ApplicationMessageCatalog = {
  packageName: '@happyvertical/smrt-reactions',
  messages: [
    {
      key: 'reactions.kind.celebrate',
      locale: 'es',
      template: 'Celebrar',
    },
    {
      key: 'reactions.kind.insightful',
      locale: 'es',
      template: 'Interesante',
    },
    {
      key: 'reactions.kind.like',
      locale: 'es',
      template: 'Me gusta',
    },
    {
      key: 'reactions.kind.love',
      locale: 'es',
      template: 'Me encanta',
    },
    {
      key: 'reactions.kind.other',
      locale: 'es',
      template: 'Reacción',
    },
    {
      key: 'reactions.kind.support',
      locale: 'es',
      template: 'Apoyo',
    },
    {
      key: 'reactions.poll.total_votes_one',
      locale: 'es',
      template: '{count} voto en total',
    },
    {
      key: 'reactions.poll.total_votes_other',
      locale: 'es',
      template: '{count} votos en total',
    },
    {
      key: 'reactions.poll.votes_for',
      locale: 'es',
      template: 'Votos para {option}',
    },
    {
      key: 'reactions.pollcard.unable_to_record_vote_please_try_again',
      locale: 'es',
      template: 'No se pudo registrar el voto. Inténtalo de nuevo.',
    },
    {
      key: 'reactions.pollcard.voting_is_closed',
      locale: 'es',
      template: 'La votación está cerrada.',
    },
    {
      key: 'reactions.reactionbar.reactions',
      locale: 'es',
      template: 'Reacciones',
    },
    {
      key: 'reactions.reactionbar.unable_to_update_reaction_please_try_again',
      locale: 'es',
      template: 'No se pudo actualizar la reacción. Inténtalo de nuevo.',
    },
  ],
};
