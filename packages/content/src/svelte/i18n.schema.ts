import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const schemaMessages = defineMessages({
  'content.schema.ContentContribution.contributorId.description':
    'The person who sent this in.',
  'content.schema.ContentContribution.contributionTypeKey.description':
    'What kind of submission it is, such as an article or a letter.',
  'content.schema.ContentContribution.status.description':
    'Where the submission stands, from submitted to approved, rejected or published.',
  'content.schema.ContentContribution.channel.description':
    'How it arrived: through the website or by email.',
  'content.schema.ContentContribution.title.description':
    'The headline the contributor gave it.',
  'content.schema.ContentContribution.description.description':
    'A short summary of the submission.',
  'content.schema.ContentContribution.body.description':
    'The full text as it was sent in.',
  'content.schema.ContentContribution.contributorName.description':
    'The name the contributor gave.',
  'content.schema.ContentContribution.editorNotes.description':
    'Notes from your team about this submission.',
  'content.schema.ContentContributor.email.description':
    'The email address the contributor writes in from.',
  'content.schema.ContentContributor.name.description':
    'The name the contributor goes by.',
  'content.schema.ContentContributor.trustLevel.description':
    'How far you trust what they send in: standard, trusted or blocked.',
  'content.schema.ContentCorrection.contentId.description':
    'The piece being corrected.',
  'content.schema.ContentCorrection.correctionType.description':
    'What kind of mistake it fixes: a fact, a safety concern, wording or something else.',
  'content.schema.ContentCorrection.status.description':
    'Where the correction stands: a draft, published or retracted.',
  'content.schema.ContentCorrection.summary.description':
    'A short note on what was wrong and how it was fixed.',
  'content.schema.ContentCorrection.incorrectText.description':
    'The wording that was wrong.',
  'content.schema.ContentCorrection.correctedText.description':
    'The wording that replaces it.',
  'content.schema.ContentCorrection.publicNote.description':
    'The note readers see about this correction.',
  'content.schema.ContentCorrection.publishedAt.description':
    'When the correction was made public.',
  'content.schema.ContentReview.contentId.description':
    'The piece that was reviewed.',
  'content.schema.ContentReview.kind.description':
    'What the review checked: facts, safety or a custom policy.',
  'content.schema.ContentReview.policyKey.description':
    'The policy the piece was checked against.',
  'content.schema.ContentReview.status.description':
    'The outcome: pending, passed, flagged, failed or waived.',
  'content.schema.ContentReview.summary.description':
    'A short account of what the review found.',
  'content.schema.ContentReview.reviewer.description':
    'Who or what carried out the review.',
  'content.schema.ContentReview.createdAt.description':
    'When the review was done.',
  'content.schema.ContentVersion.contentId.description':
    'The piece this version belongs to.',
  'content.schema.ContentVersion.version.description':
    'The number of this version, counting up from one.',
  'content.schema.ContentVersion.kind.description':
    'Why the version was saved: a draft, a review, a publication or a correction.',
  'content.schema.ContentVersion.title.description':
    'The headline as it was in this version.',
  'content.schema.ContentVersion.status.description':
    'Where the piece stood when this version was saved.',
  'content.schema.ContentVersion.summary.description':
    'A short note on what changed in this version.',
  'content.schema.ContentVersion.createdAt.description':
    'When this version was saved.',
  'content.schema.Content.type.description':
    'What kind of piece this is, such as an article or a document.',
  'content.schema.Content.author.description': 'Who wrote this piece.',
  'content.schema.Content.name.description':
    'A short name used to find this piece in lists.',
  'content.schema.Content.title.description': 'The headline readers see.',
  'content.schema.Content.description.description':
    'A one or two sentence summary of the piece.',
  'content.schema.Content.body.description': 'The full text of the piece.',
  'content.schema.Content.publish_date.description':
    'The date the piece went out, or is due to go out.',
  'content.schema.Content.tags.description':
    'Words that group pieces by subject.',
  'content.schema.Content.category.description':
    'The one section the piece belongs to, such as news or local.',
  'content.schema.Content.status.description':
    'Where the piece stands: draft, in review, published or archived.',
});
