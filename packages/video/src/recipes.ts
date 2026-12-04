/**
 * Declared recipes for smrt-video (#4409, #4437): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { Character } from './character.js';
import { Scene } from './scene.js';
import { VideoComposition } from './video-composition.js';
import { VideoSequence } from './video-sequence.js';
import { VideoShot } from './video-shot.js';

/**
 * Video: plan a video from the whole piece down to each shot, with the
 * characters and scenes that appear in it.
 *
 * Left out on purpose: Performer (a face-likeness record behind a character;
 * technical, and Character already carries what a person needs), VideoWorkflow
 * (a render template), CompositeJob (a render job) and the owned-asset joins
 * (closed to the generated surface).
 */
export class VideoLibraryRecipe extends SmrtRecipe {
  static id = 'video.library';
  static help = './library.recipe.md';
  static label = 'Video';
  static labelKey = 'video.recipes.library.label';
  static summary =
    'Plan each video as sequences and shots, with the characters and scenes that appear in it.';
  static summaryKey =
    'video.recipe.plan_each_video_as_sequences_and_shots_with_the_characters_and_scenes_that_appear_in_it';
  static synonyms = [
    'videos',
    'video production',
    'video scripts',
    'shots',
    'storyboard',
    'characters and scenes',
  ];
  static section = {
    id: 'publish',
    label: 'Publish',
    labelKey: 'video.recipe.publish',
    icon: 'fileText',
    description: 'What you write, record and put out.',
    descriptionKey: 'video.recipe.what_you_write_record_and_put_out',
  };
  static models = [
    VideoComposition,
    VideoSequence,
    VideoShot,
    Character,
    Scene,
  ];
  static nav = [
    {
      label: 'Videos',
      labelKey: 'video.recipe.videos',
      model: VideoComposition,
      icon: 'layers',
      description: 'Each finished video you are putting together.',
      descriptionKey:
        'video.recipe.each_finished_video_you_are_putting_together',
      noun: 'video',
      nounKey: 'video.recipe.video',
    },
    {
      label: 'Sequences',
      labelKey: 'video.recipe.sequences',
      model: VideoSequence,
      icon: 'folder',
      description: 'The parts of a video, in the order they play.',
      descriptionKey:
        'video.recipe.the_parts_of_a_video_in_the_order_they_play',
      noun: 'sequence',
      nounKey: 'video.recipe.sequence',
    },
    {
      label: 'Shots',
      labelKey: 'video.recipe.shots',
      model: VideoShot,
      icon: 'fileText',
      description: 'Each clip in a sequence, with the words spoken in it.',
      descriptionKey:
        'video.recipe.each_clip_in_a_sequence_with_the_words_spoken_in_it',
      noun: 'shot',
      nounKey: 'video.recipe.shot',
    },
    {
      label: 'Characters',
      labelKey: 'video.recipe.characters',
      model: Character,
      icon: 'users',
      description: 'The on-screen presenters, with their look and voice.',
      descriptionKey:
        'video.recipe.the_on_screen_presenters_with_their_look_and_voice',
      noun: 'character',
      nounKey: 'video.recipe.character',
    },
    {
      label: 'Scenes',
      labelKey: 'video.recipe.scenes',
      model: Scene,
      icon: 'home',
      description: 'The backgrounds your characters appear in front of.',
      descriptionKey:
        'video.recipe.the_backgrounds_your_characters_appear_in_front_of',
      noun: 'scene',
      nounKey: 'video.recipe.scene',
    },
  ];
  static options = {
    VideoComposition: {
      fields: {
        name: { order: 1 },
        description: { order: 2 },
        fps: {
          label: 'Frames per second',
          labelKey: 'video.recipe.frames_per_second',
          order: 3,
        },
        width: { order: 4 },
        height: { order: 5 },
        durationInFrames: {
          label: 'Length in frames',
          labelKey: 'video.recipe.length_in_frames',
          order: 6,
        },
        renderStatus: {
          label: 'Render status',
          labelKey: 'video.recipe.render_status',
          order: 7,
        },
        renderProgress: {
          label: 'Render progress',
          labelKey: 'video.recipe.render_progress',
          order: 8,
        },
        title: { visibility: 'advanced' },
        body: {
          label: 'Notes',
          labelKey: 'video.recipe.notes',
          visibility: 'advanced',
        },
        author: { visibility: 'advanced' },
        publish_date: {
          label: 'Publish date',
          labelKey: 'video.recipe.publish_date',
          visibility: 'advanced',
        },
        url: {
          label: 'Web address',
          labelKey: 'video.recipe.web_address',
          visibility: 'advanced',
        },
        language: { visibility: 'advanced' },
        tags: { visibility: 'advanced' },
        category: { visibility: 'advanced' },
        status: {
          label: 'Publishing status',
          labelKey: 'video.recipe.publishing_status',
          visibility: 'advanced',
        },
        thumbnailAssetId: {
          label: 'Thumbnail',
          labelKey: 'video.recipe.thumbnail',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        type: { visibility: 'hidden' },
        variant: { visibility: 'hidden' },
        fileKey: { visibility: 'hidden' },
        bodyFormat: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
        original_url: { visibility: 'hidden' },
        state: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    VideoSequence: {
      fields: {
        name: { order: 1 },
        compositionId: {
          label: 'Video',
          labelKey:
            'video.recipes.library.options.VideoSequence.fields.compositionId.label',
          order: 2,
        },
        position: { label: 'Order', labelKey: 'video.recipe.order', order: 3 },
        description: { order: 4 },
        durationInFrames: {
          label: 'Length in frames',
          labelKey: 'video.recipe.length_in_frames',
          order: 5,
        },
        transitionType: {
          label: 'Transition to next',
          labelKey: 'video.recipe.transition_to_next',
          order: 6,
        },
        transitionDurationFrames: {
          label: 'Transition length in frames',
          labelKey: 'video.recipe.transition_length_in_frames',
          visibility: 'advanced',
        },
        title: { visibility: 'advanced' },
        body: {
          label: 'Notes',
          labelKey: 'video.recipe.notes',
          visibility: 'advanced',
        },
        author: { visibility: 'advanced' },
        publish_date: {
          label: 'Publish date',
          labelKey: 'video.recipe.publish_date',
          visibility: 'advanced',
        },
        url: {
          label: 'Web address',
          labelKey: 'video.recipe.web_address',
          visibility: 'advanced',
        },
        language: { visibility: 'advanced' },
        tags: { visibility: 'advanced' },
        category: { visibility: 'advanced' },
        status: {
          label: 'Publishing status',
          labelKey: 'video.recipe.publishing_status',
          visibility: 'advanced',
        },
        thumbnailAssetId: {
          label: 'Thumbnail',
          labelKey: 'video.recipe.thumbnail',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        type: { visibility: 'hidden' },
        variant: { visibility: 'hidden' },
        fileKey: { visibility: 'hidden' },
        bodyFormat: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
        original_url: { visibility: 'hidden' },
        state: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    VideoShot: {
      fields: {
        name: { order: 1 },
        sequenceId: {
          label: 'Sequence',
          labelKey:
            'video.recipes.library.options.VideoShot.fields.sequenceId.label',
          order: 2,
        },
        position: { label: 'Order', labelKey: 'video.recipe.order', order: 3 },
        scriptText: {
          label: 'Script',
          labelKey: 'video.recipe.script',
          order: 4,
        },
        sceneId: {
          label: 'Scene',
          labelKey:
            'video.recipes.library.options.VideoShot.fields.sceneId.label',
          order: 5,
        },
        targetDuration: {
          label: 'Target length in seconds',
          labelKey: 'video.recipe.target_length_in_seconds',
          order: 6,
        },
        durationInFrames: {
          label: 'Length in frames',
          labelKey: 'video.recipe.length_in_frames',
          order: 7,
        },
        shotStatus: {
          label: 'Status',
          labelKey: 'video.recipe.status',
          order: 8,
        },
        description: { visibility: 'advanced' },
        progress: { visibility: 'advanced' },
        statusMessage: {
          label: 'Status message',
          labelKey: 'video.recipe.status_message',
          visibility: 'advanced',
        },
        errorMessage: {
          label: 'Error message',
          labelKey: 'video.recipe.error_message',
          visibility: 'advanced',
        },
        scriptWordCount: {
          label: 'Words in script',
          labelKey: 'video.recipe.words_in_script',
          visibility: 'advanced',
        },
        trimBeforeFrames: {
          label: 'Trim from start in frames',
          labelKey: 'video.recipe.trim_from_start_in_frames',
          visibility: 'advanced',
        },
        trimAfterFrames: {
          label: 'Trim from end in frames',
          labelKey: 'video.recipe.trim_from_end_in_frames',
          visibility: 'advanced',
        },
        videoMetadata: { visibility: 'hidden' },
        title: { visibility: 'advanced' },
        body: {
          label: 'Notes',
          labelKey: 'video.recipe.notes',
          visibility: 'advanced',
        },
        author: { visibility: 'advanced' },
        publish_date: {
          label: 'Publish date',
          labelKey: 'video.recipe.publish_date',
          visibility: 'advanced',
        },
        url: {
          label: 'Web address',
          labelKey: 'video.recipe.web_address',
          visibility: 'advanced',
        },
        language: { visibility: 'advanced' },
        tags: { visibility: 'advanced' },
        category: { visibility: 'advanced' },
        status: {
          label: 'Publishing status',
          labelKey: 'video.recipe.publishing_status',
          visibility: 'advanced',
        },
        thumbnailAssetId: {
          label: 'Thumbnail',
          labelKey: 'video.recipe.thumbnail',
          visibility: 'advanced',
        },
        tenantId: { visibility: 'hidden' },
        type: { visibility: 'hidden' },
        variant: { visibility: 'hidden' },
        fileKey: { visibility: 'hidden' },
        bodyFormat: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
        original_url: { visibility: 'hidden' },
        state: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
      },
    },
    Character: {
      fields: {
        name: { order: 1 },
        description: { order: 2 },
        imageAssetId: {
          label: 'Picture',
          labelKey: 'video.recipe.picture',
          order: 3,
        },
        voiceProfileId: {
          label: 'Voice',
          labelKey: 'video.recipe.voice',
          order: 4,
        },
        defaultSceneId: {
          label: 'Usual scene',
          labelKey: 'video.recipe.usual_scene',
          order: 5,
        },
        status: { order: 6 },
        performerId: {
          label: 'Performer',
          labelKey: 'video.recipe.performer',
          visibility: 'advanced',
        },
        baseMotionAssetId: {
          label: 'Base motion video',
          labelKey: 'video.recipe.base_motion_video',
          visibility: 'advanced',
        },
        profileId: {
          label: 'Profile',
          labelKey: 'video.recipe.profile',
          visibility: 'advanced',
        },
        brandingKit: { visibility: 'hidden' },
        sceneConfigs: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
      },
    },
    Scene: {
      fields: {
        name: { order: 1 },
        description: { order: 2 },
        sourceType: {
          label: 'Kind of background',
          labelKey: 'video.recipe.kind_of_background',
          order: 3,
        },
        sourceAssetId: {
          label: 'Background picture or video',
          labelKey: 'video.recipe.background_picture_or_video',
          order: 4,
        },
        status: { order: 5 },
        projection: { visibility: 'advanced' },
        location: { visibility: 'hidden' },
        viewpoints: { visibility: 'hidden' },
        lightingProfile: { visibility: 'hidden' },
        anchorPoints: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
      },
    },
  } as const;
}
