/** Spanish labels and authored help for stock field-policy controls. */
export const fieldSpanishMessages = {
  'voice.fields.VoiceOutput.voiceProfileId.label': 'Perfil de voz',
  'voice.fields.VoiceOutput.voiceProfileId.description':
    'La voz que leyó el texto.',
  'voice.fields.VoiceOutput.sourceText.label': 'Texto de origen',
  'voice.fields.VoiceOutput.sourceText.description':
    'El texto que se leyó en voz alta.',
  'voice.fields.VoiceOutput.audioAssetId.label': 'Recurso de audio',
  'voice.fields.VoiceOutput.audioAssetId.description':
    'El archivo de audio de la grabación.',
  'voice.fields.VoiceOutput.duration.label': 'Duración',
  'voice.fields.VoiceOutput.duration.description':
    'La duración de la grabación, en segundos.',
  'voice.fields.VoiceOutput.wordTimings.label': 'Tiempos de las palabras',
  'voice.fields.VoiceOutput.audioMetadata.label': 'Metadatos de audio',
  'voice.fields.VoiceProfile.name.label': 'Nombre',
  'voice.fields.VoiceProfile.name.description':
    'Cómo llama a esta voz, por ejemplo "Narrador cálido".',
  'voice.fields.VoiceProfile.description.label': 'Descripción',
  'voice.fields.VoiceProfile.description.description':
    'Una nota sobre cómo suena la voz y para qué la utiliza.',
  'voice.fields.VoiceProfile.language.label': 'Idioma',
  'voice.fields.VoiceProfile.language.description':
    'El idioma que habla la voz.',
  'voice.fields.VoiceProfile.gender.label': 'Género',
  'voice.fields.VoiceProfile.gender.description':
    'Si la voz suena male (masculina), female (femenina) o neutral (neutra).',
  'voice.fields.VoiceProfile.designPrompt.label': 'Descripción de la voz',
  'voice.fields.VoiceProfile.designPrompt.description':
    'Describa con sus propias palabras la voz que desea cuando no haya una grabación que copiar.',
  'voice.fields.VoiceProfile.sampleAssetId.label': 'Grabación de muestra',
  'voice.fields.VoiceProfile.sampleAssetId.description':
    'La grabación de la que se copia la voz, si existe. Déjelo vacío para una voz descrita.',
  'voice.fields.VoiceProfile.voiceData.label': 'Datos de voz',
  'voice.fields.VoiceProfile.defaultSpeed.label': 'Velocidad predeterminada',
  'voice.fields.VoiceProfile.defaultPitch.label': 'Tono predeterminado',
  'voice.fields.VoiceProfile.status.label': 'Estado',
  'voice.fields.VoiceProfile.status.description':
    'El estado de la voz: pendiente, en preparación, lista para usar o fallida. El servicio de voz lo actualiza.',
  'voice.fields.VoiceProfile.provider.label': 'Proveedor',
  'voice.fields.VoiceProfile.errorMessage.label': 'Mensaje de error',
  'voice.fields.VoiceSample.voiceProfileId.label': 'Perfil de voz',
  'voice.fields.VoiceSample.voiceProfileId.description':
    'La voz a la que pertenece esta grabación.',
  'voice.fields.VoiceSample.assetId.label': 'Recurso',
  'voice.fields.VoiceSample.assetId.description':
    'El archivo de audio de la grabación.',
  'voice.fields.VoiceSample.duration.label': 'Duración',
  'voice.fields.VoiceSample.duration.description':
    'La duración de la grabación, en segundos. Se necesitan al menos tres.',
  'voice.fields.VoiceSample.transcription.label': 'Transcripción',
  'voice.fields.VoiceSample.transcription.description':
    'Las palabras de la grabación, por escrito.',
  'voice.fields.VoiceSample.quality.label': 'Calidad',
  'voice.fields.VoiceSample.quality.description':
    'La calidad de la grabación: low (baja), medium (media) o high (alta). Una de calidad baja no puede utilizarse para copiar una voz.',
  'voice.fields.VoiceSample.sampleRate.label': 'Frecuencia de muestreo',
  'voice.fields.VoiceSample.channels.label': 'Canales',
  'voice.fields.VoiceSample.format.label': 'Formato',
  'voice.fields.VoiceSample.isPrimary.label': 'Muestra principal',
  'voice.fields.VoiceSample.isPrimary.description':
    'Marque la grabación que mejor representa la voz.',
} as const;
