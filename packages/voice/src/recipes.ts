/**
 * Declared recipes for smrt-voice (#4409, #4437): user-facing units of
 * functionality an app or agent can pick instead of the whole package.
 * The scanner reads these statics into the `recipes` array of `manifest.json`
 * and `smrt-knowledge.json`; nothing here runs at that point.
 *
 * @packageDocumentation
 */

import { SmrtRecipe } from '@happyvertical/smrt-core';
import { VoiceOutput } from './voice-output.js';
import { VoiceProfile } from './voice-profile.js';
import { VoiceSample } from './voice-sample.js';

/** Voice: the voices your app can speak in, and the speech it has generated. */
export class VoiceProfilesRecipe extends SmrtRecipe {
  static id = 'voice.profiles';
  static help = './profiles.recipe.md';
  static label = 'Voice';
  static labelKey = 'voice.recipes.voice.profiles.label';
  static summary =
    'Set up the voices your app can speak in, from a description or a recorded clip, and keep the speech it generates.';
  static summaryKey = 'voice.recipes.voice.profiles.summary';
  static synonyms = [
    'voices',
    'text to speech',
    'read aloud',
    'voice cloning',
    'narration',
    'speech',
  ];
  static section = {
    id: 'publish',
    label: 'Publish',
    labelKey: 'voice.recipes.voice.profiles.section.label',
    icon: 'fileText',
    description: 'What you write, record and put out.',
    descriptionKey: 'voice.recipes.voice.profiles.section.description',
  };
  static models = [VoiceProfile, VoiceSample, VoiceOutput];
  static nav = [
    {
      label: 'Voices',
      labelKey: 'voice.recipes.voice.profiles.nav.voiceprofile.label',
      model: VoiceProfile,
      icon: 'users',
      description:
        'The voices your app can speak in, described in words or copied from a clip.',
      descriptionKey:
        'voice.recipes.voice.profiles.nav.voiceprofile.description',
      noun: 'voice',
      nounKey: 'voice.recipes.voice.profiles.nav.voiceprofile.noun',
    },
    {
      label: 'Samples',
      labelKey: 'voice.recipes.voice.profiles.nav.voicesample.label',
      model: VoiceSample,
      icon: 'folder',
      description: 'The recorded clips a voice is copied from.',
      descriptionKey:
        'voice.recipes.voice.profiles.nav.voicesample.description',
      noun: 'sample',
      nounKey: 'voice.recipes.voice.profiles.nav.voicesample.noun',
    },
    {
      label: 'Generated speech',
      labelKey: 'voice.recipes.voice.profiles.nav.voiceoutput.label',
      model: VoiceOutput,
      icon: 'fileText',
      description: 'Every recording the app has read aloud, with its text.',
      descriptionKey:
        'voice.recipes.voice.profiles.nav.voiceoutput.description',
      noun: 'recording',
      nounKey: 'voice.recipes.voice.profiles.nav.voiceoutput.noun',
    },
  ];
  static options = {
    VoiceProfile: {
      fields: {
        name: { order: 1 },
        description: { order: 2 },
        language: { order: 3 },
        gender: { order: 4 },
        designPrompt: {
          label: 'Describe the voice',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceprofile.fields.designprompt.label',
          order: 5,
        },
        sampleAssetId: {
          label: 'Sample clip',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceprofile.fields.sampleassetid.label',
          order: 6,
        },
        status: { order: 7 },
        defaultSpeed: {
          label: 'Speed',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceprofile.fields.defaultspeed.label',
          visibility: 'advanced',
        },
        defaultPitch: {
          label: 'Pitch',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceprofile.fields.defaultpitch.label',
          visibility: 'advanced',
        },
        provider: {
          label: 'Speech service',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceprofile.fields.provider.label',
          visibility: 'advanced',
        },
        errorMessage: {
          label: 'What went wrong',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceprofile.fields.errormessage.label',
          visibility: 'advanced',
        },
        voiceData: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
      },
    },
    VoiceSample: {
      fields: {
        voiceProfileId: {
          label: 'Voice',
          labelKey:
            'voice.recipes.voice.profiles.options.voicesample.fields.voiceprofileid.label',
          order: 1,
        },
        assetId: {
          label: 'Audio file',
          labelKey:
            'voice.recipes.voice.profiles.options.voicesample.fields.assetid.label',
          order: 2,
        },
        duration: {
          label: 'Length in seconds',
          labelKey:
            'voice.recipes.voice.profiles.options.voicesample.fields.duration.label',
          order: 3,
        },
        transcription: {
          label: 'What is said',
          labelKey:
            'voice.recipes.voice.profiles.options.voicesample.fields.transcription.label',
          order: 4,
        },
        quality: { order: 5 },
        isPrimary: {
          label: 'Main clip',
          labelKey:
            'voice.recipes.voice.profiles.options.voicesample.fields.isprimary.label',
          order: 6,
        },
        sampleRate: { visibility: 'advanced' },
        channels: { visibility: 'advanced' },
        format: { visibility: 'advanced' },
        tenantId: { visibility: 'hidden' },
      },
    },
    VoiceOutput: {
      fields: {
        name: {
          label: 'Title',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceoutput.fields.name.label',
          order: 1,
        },
        sourceText: {
          label: 'Text',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceoutput.fields.sourcetext.label',
          order: 2,
        },
        voiceProfileId: {
          label: 'Voice',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceoutput.fields.voiceprofileid.label',
          order: 3,
        },
        audioAssetId: {
          label: 'Audio file',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceoutput.fields.audioassetid.label',
          order: 4,
        },
        duration: {
          label: 'Length in seconds',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceoutput.fields.duration.label',
          order: 5,
        },
        description: { visibility: 'advanced' },
        author: { visibility: 'advanced' },
        publish_date: {
          label: 'Date',
          labelKey:
            'voice.recipes.voice.profiles.options.voiceoutput.fields.publish_date.label',
          visibility: 'advanced',
        },
        language: { visibility: 'advanced' },
        wordTimings: { visibility: 'hidden' },
        audioMetadata: { visibility: 'hidden' },
        type: { visibility: 'hidden' },
        variant: { visibility: 'hidden' },
        fileKey: { visibility: 'hidden' },
        body: { visibility: 'hidden' },
        bodyFormat: { visibility: 'hidden' },
        url: { visibility: 'hidden' },
        source: { visibility: 'hidden' },
        original_url: { visibility: 'hidden' },
        tags: { visibility: 'hidden' },
        category: { visibility: 'hidden' },
        status: { visibility: 'hidden' },
        state: { visibility: 'hidden' },
        metadata: { visibility: 'hidden' },
        thumbnailAssetId: { visibility: 'hidden' },
        tenantId: { visibility: 'hidden' },
      },
    },
  } as const;
}
