/**
 * Declared recipes for smrt-content (#4409): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Content } from './content.js';
import { ContentContribution } from './content-contribution.js';
import { ContentContributor } from './content-contributor.js';
import { ContentCorrection } from './content-correction.js';
import { ContentReview } from './content-review.js';
import { ContentVersion } from './content-version.js';

/**
 * Articles: Write pieces, publish them, and keep the record straight.
 *
 * The `Article` subclass is closed to the generated surfaces, so the nav
 * entry is the exposed base `Content` narrowed to `type = 'article'`, the
 * value the package's own screens and assistant use for an article.
 */
export class ArticlesRecipe extends SmrtRecipe {
  static id = 'content.articles';
  static help = './articles.recipe.md';
  static label = 'Articles';
  static labelKey = 'content.recipe.label_1';
  static summary =
    'Write articles, publish them, and keep a record of every change, review and correction.';
  static summaryKey = 'content.recipe.summary_2';
  static synonyms = [
    'articles',
    'posts',
    'blog',
    'news',
    'stories',
    'drafts',
    'publishing',
  ];
  static section = {
    id: 'publish',
    label: 'Publish',
    labelKey: 'content.recipe.label_3',
    icon: 'fileText',
    description: 'What you write, record and put out.',
    descriptionKey: 'content.recipe.description_4',
  };
  static models = [
    Content,
    ContentVersion,
    ContentCorrection,
    ContentReview,
    ContentContribution,
    ContentContributor,
  ];
  static nav = [
    {
      label: 'Articles',
      labelKey: 'content.recipe.label_5',
      model: Content,
      key: 'articles',
      icon: 'fileText',
      description: 'Every article, from first draft to published.',
      descriptionKey: 'content.recipe.description_6',
      noun: 'article',
      nounKey: 'content.recipe.noun_7',
      filter: { field: 'type', value: 'article' },
    },
    {
      label: 'Versions',
      labelKey: 'content.recipe.label_8',
      model: ContentVersion,
      icon: 'layers',
      description: 'Each saved state of an article, so nothing is lost.',
      descriptionKey: 'content.recipe.description_9',
      noun: 'version',
      nounKey: 'content.recipe.noun_10',
    },
    {
      label: 'Corrections',
      labelKey: 'content.recipe.label_11',
      model: ContentCorrection,
      icon: 'wrench',
      description: 'Fixes made to an article after it went out.',
      descriptionKey: 'content.recipe.description_12',
      noun: 'correction',
      nounKey: 'content.recipe.noun_13',
    },
    {
      label: 'Reviews',
      labelKey: 'content.recipe.label_14',
      model: ContentReview,
      icon: 'book',
      description: 'What the checks found before an article went out.',
      descriptionKey: 'content.recipe.description_15',
      noun: 'review',
      nounKey: 'content.recipe.noun_16',
    },
    {
      label: 'Contributions',
      labelKey: 'content.recipe.label_17',
      model: ContentContribution,
      icon: 'users',
      description: 'Pieces sent in by readers and outside writers.',
      descriptionKey: 'content.recipe.description_18',
      noun: 'contribution',
      nounKey: 'content.recipe.noun_19',
    },
  ];
  static options = {
    Content: {
      fields: {
        title: { order: 1 },
        name: {
          label: 'Short name',
          labelKey: 'content.recipe.label_20',
          order: 2,
        },
        type: {
          label: 'Kind',
          labelKey: 'content.recipe.label_21',
          order: 3,
          default: 'article',
        },
        status: { order: 4 },
        description: {
          label: 'Summary',
          labelKey: 'content.recipe.label_22',
          order: 5,
        },
        body: { order: 6 },
        author: { order: 7 },
        publish_date: {
          label: 'Published on',
          labelKey: 'content.recipe.label_23',
          order: 8,
        },
        category: {
          label: 'Section',
          labelKey: 'content.recipe.label_24',
          order: 9,
        },
        tags: { order: 10 },
        language: { visibility: 'advanced' },
        state: { visibility: 'advanced' },
        url: {
          label: 'Web address',
          labelKey: 'content.recipe.label_25',
          visibility: 'advanced',
        },
        source: { visibility: 'advanced' },
        original_url: {
          label: 'Original web address',
          labelKey: 'content.recipe.label_26',
          visibility: 'advanced',
        },
        thumbnailAssetId: {
          label: 'Picture',
          labelKey: 'content.recipe.label_27',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        variant: { visibility: 'hidden' },
        fileKey: { visibility: 'hidden' },
        bodyFormat: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    ContentVersion: {
      fields: {
        contentId: {
          label: 'Article',
          labelKey: 'content.recipe.label_28',
          order: 1,
        },
        version: {
          label: 'Version number',
          labelKey: 'content.recipe.label_29',
          order: 2,
        },
        kind: { order: 3 },
        summary: { order: 4 },
        title: { order: 5 },
        status: { order: 6 },
        createdAt: {
          label: 'Saved on',
          labelKey: 'content.recipe.label_30',
          order: 7,
        },
        description: {
          label: 'Summary at the time',
          labelKey: 'content.recipe.label_31',
          visibility: 'advanced',
        },
        body: {
          label: 'Text at the time',
          labelKey: 'content.recipe.label_32',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        snapshot: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
    ContentCorrection: {
      fields: {
        contentId: {
          label: 'Article',
          labelKey: 'content.recipe.label_33',
          order: 1,
        },
        correctionType: {
          label: 'Kind',
          labelKey: 'content.recipe.label_34',
          order: 2,
        },
        status: { order: 3 },
        summary: { order: 4 },
        incorrectText: {
          label: 'What was wrong',
          labelKey: 'content.recipe.label_35',
          order: 5,
        },
        correctedText: {
          label: 'What it should say',
          labelKey: 'content.recipe.label_36',
          order: 6,
        },
        publicNote: {
          label: 'Note to readers',
          labelKey: 'content.recipe.label_37',
          order: 7,
        },
        publishedAt: {
          label: 'Published on',
          labelKey: 'content.recipe.label_38',
          order: 8,
        },
        contentVersionId: {
          label: 'Version',
          labelKey: 'content.recipe.label_39',
          visibility: 'advanced',
        },
        factId: { visibility: 'hidden' },
        replacementFactId: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        createdAt: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
    ContentReview: {
      fields: {
        contentId: {
          label: 'Article',
          labelKey: 'content.recipe.label_40',
          order: 1,
        },
        kind: { order: 2 },
        policyKey: {
          label: 'Policy',
          labelKey: 'content.recipe.label_41',
          order: 3,
        },
        status: {
          label: 'Outcome',
          labelKey: 'content.recipe.label_42',
          order: 4,
        },
        summary: { order: 5 },
        reviewer: { order: 6 },
        createdAt: {
          label: 'Reviewed on',
          labelKey: 'content.recipe.label_43',
          order: 7,
        },
        contentVersionId: {
          label: 'Version',
          labelKey: 'content.recipe.label_44',
          visibility: 'advanced',
        },
        findings: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
    ContentContribution: {
      fields: {
        title: { order: 1 },
        contributorName: {
          label: 'From',
          labelKey: 'content.recipe.label_45',
          order: 2,
        },
        contributionTypeKey: {
          label: 'Kind',
          labelKey: 'content.recipe.label_46',
          order: 3,
        },
        status: { order: 4 },
        channel: {
          label: 'Arrived by',
          labelKey: 'content.recipe.label_47',
          order: 5,
        },
        description: {
          label: 'Summary',
          labelKey: 'content.recipe.label_48',
          order: 6,
        },
        body: { order: 7 },
        editorNotes: {
          label: 'Your notes',
          labelKey: 'content.recipe.label_49',
          order: 8,
        },
        contributorId: {
          label: 'Contributor',
          labelKey: 'content.recipe.label_50',
          order: 9,
        },
        contributorEmail: {
          label: 'Email',
          labelKey: 'content.recipe.label_51',
          visibility: 'advanced',
        },
        promotedContentId: {
          label: 'Published as',
          labelKey: 'content.recipe.label_52',
          visibility: 'advanced',
        },
        intakeDecision: { visibility: 'advanced' },
        revisionCount: {
          label: 'Times revised',
          labelKey: 'content.recipe.label_53',
          visibility: 'advanced',
        },
        threadKey: { visibility: 'hidden' },
        sourceMessageId: { visibility: 'hidden' },
        approvedAt: { visibility: 'hidden' },
        promotedAt: { visibility: 'hidden' },
        rejectedAt: { visibility: 'hidden' },
        withdrawnAt: { visibility: 'hidden' },
        requestedChangesAt: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        createdAt: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
    ContentContributor: {
      fields: {
        name: { order: 1 },
        email: { order: 2 },
        trustLevel: {
          label: 'Trust',
          labelKey: 'content.recipe.label_54',
          order: 3,
        },
        profileId: {
          label: 'Person',
          labelKey: 'content.recipe.label_55',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        createdAt: { visibility: 'hidden' },
        updatedAt: { visibility: 'hidden' },
      },
    },
  } as const;
}
