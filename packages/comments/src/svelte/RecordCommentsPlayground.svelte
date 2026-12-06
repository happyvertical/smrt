<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from './strings.js';

const { t } = useI18n();

import { recordCommentsDemo } from './demo.js';
import RecordComments, {
  type RecordCommentView,
} from './RecordComments.svelte';

const seededComments = recordCommentsDemo.map((comment) => ({ ...comment }));
let postedComments = $state<Pick<RecordCommentView, 'id' | 'body'>[]>([]);
const authorLabel = $derived(
  t(L['comments.recordcommentsplayground.current_user']),
);
const comments = $derived([
  ...seededComments,
  ...postedComments.map((comment) => ({ ...comment, authorLabel })),
]);
let nextId = 3;
function addComment(body: string) {
  postedComments = [
    ...postedComments,
    { id: `demo-comment-${nextId++}`, body },
  ];
}
</script>

<p data-smrt-component="RecordCommentsPlayground">{t(L['comments.recordcommentsplayground.sample_record_discussion_comments_stay_in_this_preview_and_do_not_send_noti'])}</p>
<RecordComments contextKey="playground:sample-record" {comments} onsubmit={addComment} />
