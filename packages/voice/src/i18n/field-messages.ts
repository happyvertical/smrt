/** English labels and authored help for stock field-policy controls. */
export const fieldEnglishMessages = {
  'voice.fields.VoiceOutput.voiceProfileId.label': 'Voice profile',
  'voice.fields.VoiceOutput.voiceProfileId.description':
    'The voice that read the text.',
  'voice.fields.VoiceOutput.sourceText.label': 'Source text',
  'voice.fields.VoiceOutput.sourceText.description':
    'The text that was read aloud.',
  'voice.fields.VoiceOutput.audioAssetId.label': 'Audio asset',
  'voice.fields.VoiceOutput.audioAssetId.description':
    'The audio file of the recording.',
  'voice.fields.VoiceOutput.duration.label': 'Duration',
  'voice.fields.VoiceOutput.duration.description':
    'How long the recording runs, in seconds.',
  'voice.fields.VoiceOutput.wordTimings.label': 'Word timings',
  'voice.fields.VoiceOutput.audioMetadata.label': 'Audio metadata',
  'voice.fields.VoiceProfile.name.label': 'Name',
  'voice.fields.VoiceProfile.name.description':
    'What you call this voice, such as "Warm narrator".',
  'voice.fields.VoiceProfile.description.label': 'Description',
  'voice.fields.VoiceProfile.description.description':
    'A note on how the voice sounds and what you use it for.',
  'voice.fields.VoiceProfile.language.label': 'Language',
  'voice.fields.VoiceProfile.language.description':
    'The language the voice speaks.',
  'voice.fields.VoiceProfile.gender.label': 'Gender',
  'voice.fields.VoiceProfile.gender.description':
    'Whether the voice sounds male, female or neutral.',
  'voice.fields.VoiceProfile.designPrompt.label': 'Voice description',
  'voice.fields.VoiceProfile.designPrompt.description':
    'Describe the voice you want in your own words, when there is no clip to copy.',
  'voice.fields.VoiceProfile.sampleAssetId.label': 'Sample recording',
  'voice.fields.VoiceProfile.sampleAssetId.description':
    'The recorded clip the voice is copied from, when there is one. Leave it empty for a described voice.',
  'voice.fields.VoiceProfile.voiceData.label': 'Voice data',
  'voice.fields.VoiceProfile.defaultSpeed.label': 'Default speed',
  'voice.fields.VoiceProfile.defaultPitch.label': 'Default pitch',
  'voice.fields.VoiceProfile.status.label': 'Status',
  'voice.fields.VoiceProfile.status.description':
    'Where the voice stands: waiting, being prepared, ready to use, or failed. The speech service updates it.',
  'voice.fields.VoiceProfile.provider.label': 'Provider',
  'voice.fields.VoiceProfile.errorMessage.label': 'Error message',
  'voice.fields.VoiceSample.voiceProfileId.label': 'Voice profile',
  'voice.fields.VoiceSample.voiceProfileId.description':
    'The voice this clip belongs to.',
  'voice.fields.VoiceSample.assetId.label': 'Asset',
  'voice.fields.VoiceSample.assetId.description':
    'The audio file of the recording.',
  'voice.fields.VoiceSample.duration.label': 'Duration',
  'voice.fields.VoiceSample.duration.description':
    'How long the clip runs, in seconds. At least three is needed.',
  'voice.fields.VoiceSample.transcription.label': 'Transcription',
  'voice.fields.VoiceSample.transcription.description':
    'The words spoken in the clip, written out.',
  'voice.fields.VoiceSample.quality.label': 'Quality',
  'voice.fields.VoiceSample.quality.description':
    'How clean the recording is: low, medium or high. A low one cannot be used to copy a voice.',
  'voice.fields.VoiceSample.sampleRate.label': 'Sample rate',
  'voice.fields.VoiceSample.channels.label': 'Channels',
  'voice.fields.VoiceSample.format.label': 'Format',
  'voice.fields.VoiceSample.isPrimary.label': 'Primary sample',
  'voice.fields.VoiceSample.isPrimary.description':
    'Tick the one clip that best represents the voice.',
} as const;
