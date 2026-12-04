/**
 * Declared recipes for smrt-social (#4409): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * `OAuthState` is deliberately not listed: it is the sign-in handshake record,
 * not something a person opens.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { SocialAccount } from './social-account.js';
import { SocialPost } from './social-post.js';
import { SocialPostAnalyticsSnapshot } from './social-post-analytics-snapshot.js';

/** Social: Write posts for your social accounts and see how each one did. */
export class SocialPostsRecipe extends SmrtRecipe {
  static id = 'social.posts';
  static help = './posts.recipe.md';
  static label = 'Social';
  static labelKey = 'social.recipe.social';
  static summary =
    'Write posts for your YouTube, X, Threads and Bluesky accounts, plan when they go out and see how each one did.';
  static summaryKey =
    'social.recipe.write_posts_for_your_youtube_x_threads_and_bluesky_accounts_plan_when_they_go_out_and_see_how_each_one_did';
  static synonyms = [
    'social media',
    'social posts',
    'social accounts',
    'youtube',
    'bluesky',
    'threads',
    'tweets',
    'post results',
  ];
  static section = {
    id: 'publish',
    label: 'Publish',
    labelKey: 'social.recipe.publish',
    icon: 'fileText',
    description: 'What you write, record and put out.',
    descriptionKey: 'social.recipe.what_you_write_record_and_put_out',
  };
  static models = [SocialPost, SocialAccount, SocialPostAnalyticsSnapshot];
  static nav = [
    {
      label: 'Posts',
      labelKey: 'social.recipe.posts',
      model: SocialPost,
      icon: 'fileText',
      description:
        'What you have written for each account and where it stands.',
      descriptionKey:
        'social.recipe.what_you_have_written_for_each_account_and_where_it_stands',
      noun: 'post',
      nounKey: 'social.recipe.post',
    },
    {
      label: 'Connected accounts',
      labelKey: 'social.recipe.connected_accounts',
      model: SocialAccount,
      icon: 'users',
      description: 'The social accounts you can post to, and their settings.',
      descriptionKey:
        'social.recipe.the_social_accounts_you_can_post_to_and_their_settings',
      noun: 'account',
      nounKey: 'social.recipe.account',
    },
  ];
  static options = {
    SocialPost: {
      fields: {
        socialAccountId: {
          label: 'Account',
          labelKey: 'social.recipe.account_field',
          order: 1,
        },
        title: { order: 2 },
        description: {
          label: 'Text',
          labelKey: 'social.recipe.text',
          order: 3,
        },
        hashtags: { order: 4 },
        linkUrl: { label: 'Link', labelKey: 'social.recipe.link', order: 5 },
        postType: {
          label: 'Kind of post',
          labelKey: 'social.recipe.kind_of_post',
          order: 6,
        },
        scheduledAt: {
          label: 'Planned for',
          labelKey: 'social.recipe.planned_for',
          order: 7,
        },
        status: { locked: true, order: 8 },
        publishedAt: {
          label: 'Published on',
          labelKey: 'social.recipe.published_on',
          locked: true,
          order: 9,
        },
        platformUrl: {
          label: 'Link to the post',
          labelKey: 'social.recipe.link_to_the_post',
          locked: true,
          order: 10,
        },
        videoContentId: {
          label: 'Video',
          labelKey: 'social.recipe.video',
          visibility: 'advanced',
        },
        contentId: {
          label: 'Content',
          labelKey: 'social.recipe.content',
          visibility: 'advanced',
        },
        mediaUrl: {
          label: 'Media link',
          labelKey: 'social.recipe.media_link',
          visibility: 'advanced',
        },
        errorMessage: {
          label: 'What went wrong',
          labelKey: 'social.recipe.what_went_wrong',
          visibility: 'advanced',
        },
        analyticsLastSyncedAt: {
          label: 'Results last updated',
          labelKey: 'social.recipe.results_last_updated',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        createdByUserId: { visibility: 'hidden' },
        platformPostId: { visibility: 'hidden' },
        analytics: { visibility: 'hidden' },
      },
    },
    SocialAccount: {
      fields: {
        name: { order: 1 },
        platform: { order: 2 },
        platformUsername: {
          label: 'Username',
          labelKey: 'social.recipe.username',
          order: 3,
        },
        platformUrl: {
          label: 'Profile link',
          labelKey: 'social.recipe.profile_link',
          order: 4,
        },
        status: { locked: true, order: 5 },
        isActive: {
          label: 'In use',
          labelKey: 'social.recipe.in_use',
          order: 6,
        },
        defaultHashtags: { order: 7 },
        linkBehavior: {
          label: 'Where links go',
          labelKey: 'social.recipe.where_links_go',
          order: 8,
        },
        publishMode: {
          label: 'Publishing mode',
          labelKey: 'social.recipe.publishing_mode',
          visibility: 'advanced',
        },
        publicPublishingAllowed: {
          label: 'Allow public posts',
          labelKey: 'social.recipe.allow_public_posts',
          visibility: 'advanced',
        },
        platformUserId: { visibility: 'advanced' },
        tokenExpiresAt: {
          label: 'Connection expires',
          labelKey: 'social.recipe.connection_expires',
          visibility: 'advanced',
        },
        scopes: {
          label: 'Permissions granted',
          labelKey: 'social.recipe.permissions_granted',
          visibility: 'advanced',
        },
        missingPermissions: { visibility: 'advanced' },
        errorMessage: {
          label: 'What went wrong',
          labelKey: 'social.recipe.what_went_wrong',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        accessToken: { visibility: 'hidden' },
        refreshToken: { visibility: 'hidden' },
        credentialSecretId: { visibility: 'hidden' },
        accessTokenSecretName: { visibility: 'hidden' },
        refreshTokenSecretName: { visibility: 'hidden' },
      },
    },
    SocialPostAnalyticsSnapshot: {
      fields: {
        socialPostId: {
          label: 'Post',
          labelKey: 'social.recipe.post_field',
          order: 1,
        },
        platform: { order: 2 },
        capturedAt: {
          label: 'Measured on',
          labelKey: 'social.recipe.measured_on',
          order: 3,
        },
        analytics: {
          label: 'Numbers',
          labelKey: 'social.recipe.numbers',
          order: 4,
        },
        tenantId: { visibility: 'hidden' },
        raw: { visibility: 'hidden' },
      },
    },
  } as const;
}
