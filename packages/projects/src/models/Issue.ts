/** @deprecated Use WorkItem and WorkItemOptions for new code. */

export type {
  IssueLabelVocabulary,
  IssueLabelVocabularyEntry,
  IssueLabelVocabularyResolver,
} from './RepositoryDiscussion';
export {
  WorkItem as Issue,
  type WorkItemOptions as IssueOptions,
} from './WorkItem';
