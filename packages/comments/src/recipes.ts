import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Comment } from './models/Comment.js';
import { CommentReport } from './models/CommentReport.js';
import { CommentRevision } from './models/CommentRevision.js';
import { ParticipationBan } from './models/ParticipationBan.js';
import { ParticipationPolicy } from './models/ParticipationPolicy.js';
import { ParticipationRateBucket } from './models/ParticipationRateBucket.js';

/** Discussion attached to any authorized business record. */
export class RecordCommentsRecipe extends SmrtRecipe {
  static id = 'comments.records';
  static label = 'Record comments';
  static labelKey = 'comments.recipe.record_comments';
  static summary = 'Discuss work directly on the records it concerns.';
  static summaryKey =
    'comments.recipe.discuss_work_directly_on_the_records_it_concerns';
  static synonyms = ['comments', 'mentions', 'discussion'];
  static group = {
    id: 'comments',
    label: 'Comments',
    labelKey: 'comments.recipe.comments',
    summary: 'Keep discussions alongside the records your team works on.',
    summaryKey:
      'comments.recipe.keep_discussions_alongside_the_records_your_team_works_on',
  };
  static models = [
    Comment,
    CommentRevision,
    CommentReport,
    ParticipationPolicy,
    ParticipationBan,
    ParticipationRateBucket,
  ];
  // Record discussions need an authorized parent record, not a global list.
  static nav = [];
  static runtime = 'both' as const;
  static surfaces = [
    {
      kind: 'playground',
      export: '@happyvertical/smrt-comments/svelte#RecordCommentsPlayground',
      label: 'Record discussion preview',
      labelKey: 'comments.recipe.record_discussion_preview',
    },
  ] as const;
  static demoSeed = {
    export: '@happyvertical/smrt-comments/svelte#recordCommentsDemo',
  } as const;
  static help = './comments.records.recipe.md';
}
