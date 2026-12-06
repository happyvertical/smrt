import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';
import { screenFieldSpanishMessages } from './screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from './screen-field-messages.js';

/** Pure authored recipe presentation inventory; no component/runtime imports. */
const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-voice',
  messages: [
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    {
      key: 'voice.recipes.voice.profiles.label',
      locale: 'en',
      template: 'Voice',
    },
    {
      key: 'voice.recipes.voice.profiles.summary',
      locale: 'en',
      template:
        'Set up the voices your app can speak in, from a description or a recorded clip, and keep the speech it generates.',
    },
    {
      key: 'voice.recipes.voice.profiles.section.label',
      locale: 'en',
      template: 'Publish',
    },
    {
      key: 'voice.recipes.voice.profiles.section.description',
      locale: 'en',
      template: 'What you write, record and put out.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceprofile.label',
      locale: 'en',
      template: 'Voices',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceprofile.description',
      locale: 'en',
      template:
        'The voices your app can speak in, described in words or copied from a clip.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceprofile.noun',
      locale: 'en',
      template: 'voice',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voicesample.label',
      locale: 'en',
      template: 'Samples',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voicesample.description',
      locale: 'en',
      template: 'The recorded clips a voice is copied from.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voicesample.noun',
      locale: 'en',
      template: 'sample',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceoutput.label',
      locale: 'en',
      template: 'Generated speech',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceoutput.description',
      locale: 'en',
      template: 'Every recording the app has read aloud, with its text.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceoutput.noun',
      locale: 'en',
      template: 'recording',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.designprompt.label',
      locale: 'en',
      template: 'Describe the voice',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.sampleassetid.label',
      locale: 'en',
      template: 'Sample clip',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.defaultspeed.label',
      locale: 'en',
      template: 'Speed',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.defaultpitch.label',
      locale: 'en',
      template: 'Pitch',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.provider.label',
      locale: 'en',
      template: 'Speech service',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.errormessage.label',
      locale: 'en',
      template: 'What went wrong',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.voiceprofileid.label',
      locale: 'en',
      template: 'Voice',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.assetid.label',
      locale: 'en',
      template: 'Audio file',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.duration.label',
      locale: 'en',
      template: 'Length in seconds',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.transcription.label',
      locale: 'en',
      template: 'What is said',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.isprimary.label',
      locale: 'en',
      template: 'Main clip',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.name.label',
      locale: 'en',
      template: 'Title',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.sourcetext.label',
      locale: 'en',
      template: 'Text',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.voiceprofileid.label',
      locale: 'en',
      template: 'Voice',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.audioassetid.label',
      locale: 'en',
      template: 'Audio file',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.duration.label',
      locale: 'en',
      template: 'Length in seconds',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.publish_date.label',
      locale: 'en',
      template: 'Date',
    },
    {
      key: 'voice.recipes.voice.profiles.label',
      locale: 'es',
      template: 'Voz',
    },
    {
      key: 'voice.recipes.voice.profiles.summary',
      locale: 'es',
      template:
        'Configura las voces de tu aplicación a partir de una descripción o un clip grabado, y conserva el audio que generen.',
    },
    {
      key: 'voice.recipes.voice.profiles.section.label',
      locale: 'es',
      template: 'Publicar',
    },
    {
      key: 'voice.recipes.voice.profiles.section.description',
      locale: 'es',
      template: 'Lo que escribes, grabas y publicas.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceprofile.label',
      locale: 'es',
      template: 'Voces',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceprofile.description',
      locale: 'es',
      template:
        'Las voces de tu aplicación, descritas con palabras o copiadas de un clip.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceprofile.noun',
      locale: 'es',
      template: 'voz',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voicesample.label',
      locale: 'es',
      template: 'Muestras',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voicesample.description',
      locale: 'es',
      template: 'Los clips grabados de los que se copia una voz.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voicesample.noun',
      locale: 'es',
      template: 'muestra',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceoutput.label',
      locale: 'es',
      template: 'Voz generada',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceoutput.description',
      locale: 'es',
      template:
        'Cada grabación que la aplicación ha leído en voz alta, con su texto.',
    },
    {
      key: 'voice.recipes.voice.profiles.nav.voiceoutput.noun',
      locale: 'es',
      template: 'grabación',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.designprompt.label',
      locale: 'es',
      template: 'Describir la voz',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.sampleassetid.label',
      locale: 'es',
      template: 'Clip de muestra',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.defaultspeed.label',
      locale: 'es',
      template: 'Velocidad',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.defaultpitch.label',
      locale: 'es',
      template: 'Tono',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.provider.label',
      locale: 'es',
      template: 'Servicio de voz',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceprofile.fields.errormessage.label',
      locale: 'es',
      template: 'Qué falló',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.voiceprofileid.label',
      locale: 'es',
      template: 'Voz',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.assetid.label',
      locale: 'es',
      template: 'Archivo de audio',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.duration.label',
      locale: 'es',
      template: 'Duración en segundos',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.transcription.label',
      locale: 'es',
      template: 'Texto hablado',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voicesample.fields.isprimary.label',
      locale: 'es',
      template: 'Clip principal',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.name.label',
      locale: 'es',
      template: 'Título',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.sourcetext.label',
      locale: 'es',
      template: 'Texto',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.voiceprofileid.label',
      locale: 'es',
      template: 'Voz',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.audioassetid.label',
      locale: 'es',
      template: 'Archivo de audio',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.duration.label',
      locale: 'es',
      template: 'Duración en segundos',
    },
    {
      key: 'voice.recipes.voice.profiles.options.voiceoutput.fields.publish_date.label',
      locale: 'es',
      template: 'Fecha',
    },
  ],
};

/** Pure qualified presentation defaults join the owning inventory once. */
export const messageCatalog = {
  packageName: baseMessageCatalog.packageName,
  messages: [
    ...baseMessageCatalog.messages,
    ...Object.entries(modelEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(enumEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(enumSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(screenFieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(screenFieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(modelPluralEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelPluralSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(packageEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(packageSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
