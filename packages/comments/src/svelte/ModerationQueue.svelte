<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { pluralKey } from './localization.js';
import { L } from './strings.js';

const i18n = useI18n();
const { t } = i18n;

export type ModerationStatus = 'visible' | 'hidden' | 'pending' | 'deleted';
export interface ModerationCommentView {
  id: string;
  body: string;
  authorLabel: string;
  status: ModerationStatus;
  reportCount?: number;
}
export interface Props {
  comments: readonly ModerationCommentView[];
  onmoderate?: (
    commentId: string,
    status: ModerationStatus,
  ) => void | Promise<void>;
  heading?: string;
}
let { comments, onmoderate, heading }: Props = $props();
const statusMessages: Record<string, string> = {
  visible: 'comments.moderation.status_visible',
  hidden: 'comments.moderation.status_hidden',
  pending: 'comments.moderation.status_pending',
  deleted: 'comments.moderation.status_deleted',
};
let pendingId = $state<string | null>(null);
let error = $state('');
async function moderate(commentId: string, status: ModerationStatus) {
  if (!onmoderate || pendingId) return;
  pendingId = commentId;
  error = '';
  try {
    await onmoderate(commentId, status);
  } catch {
    error =
      L[
        'comments.moderationqueue.could_not_update_this_comment_refresh_and_try_again'
      ];
  } finally {
    pendingId = null;
  }
}
</script>

<section aria-label={heading ?? t(L['comments.moderationqueue.comment_moderation'])} class="smrt-moderation-queue__root" data-smrt-component="ModerationQueue">
  <h2 data-smrt-part="title">{heading ?? t(L['comments.moderationqueue.comment_moderation'])}</h2>
  {#if error}<p role="alert">{t(error)}</p>{/if}
  <ol data-smrt-part="list">
    {#each comments as comment (comment.id)}
      <li data-smrt-part="row">
        <strong>{comment.authorLabel}</strong><p>{comment.body}</p>
        <small data-smrt-part="meta">{t(Object.hasOwn(statusMessages, comment.status) ? statusMessages[comment.status] : L['comments.moderation.status_other'])}{#if comment.reportCount} {t(pluralKey('comments.moderation.reports', comment.reportCount, i18n.locale), { count: new Intl.NumberFormat(i18n.locale).format(comment.reportCount) })}{/if}</small>
        {#if onmoderate}
          <div data-smrt-part="actions" aria-label={t(L['comments.moderation.moderate_s_comment'], { name: comment.authorLabel })}>
            <button disabled={pendingId !== null} onclick={() => void moderate(comment.id, 'visible')}>{t(L['comments.moderationqueue.approve'])}</button>
            <button disabled={pendingId !== null} onclick={() => void moderate(comment.id, 'hidden')}>{t(L['comments.moderationqueue.hide'])}</button>
            <button disabled={pendingId !== null} onclick={() => void moderate(comment.id, 'deleted')}>{t(L['comments.moderationqueue.delete'])}</button>
          </div>
        {/if}
      </li>
    {/each}
  </ol>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-moderation-queue__root {
    min-inline-size: 0;
    overflow-wrap: anywhere;
    display: grid;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  ol {
    display: grid;
    gap: var(--smrt-spacing-3, 0.75rem);
    list-style: none;
    margin: 0;
    padding: 0;
  }
  button {
    margin-inline-end: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  li {
    border-block-end: var(--smrt-hairline);
  }
}

</style>
